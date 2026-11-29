/**
 * The WebGL2 compositor (SPEC §4.3): ink lives on the GPU as one R8UI index
 * texture per frame layer; a stroke uploads only its dirty rectangle
 * (`texSubImage2D` with the bitmap's own row length, so no copy is made), and a
 * frame is composited in one pass with a 17-entry palette texture (entry 0 is
 * the paper). Everything is `texelFetch`, so sampling is exactly nearest and
 * the Stage is meant to match `compositeFrame` (cpu.ts) pixel for pixel on
 * ink-only frames. jsdom has no WebGL, so the tests check the call stream
 * (what is uploaded and drawn) through a fake context; the shader itself needs
 * a GPU check in the app (QA).
 *
 * One compositor draws to one canvas of the flipbook's size: `drawFrame
 * ("stage")` is the exact composite; `"desk"` adds the tracing guide and onion
 * skin ghosts under the current frame's ink (extra passes with alpha blending),
 * from `onion.ts`. Thumbnails come from the CPU reference.
 *
 * Without WebGL2 `createCompositor` returns the CPU compositor instead.
 */
import type { CreateCompositor } from "../api";
import type { ComposeFrame, Compositor, InkBitmap, LayerId, OnionFrames, PhotoImage, PhotoPixels } from "../types";
import { createCpuCompositor, parseHex } from "./cpu";
import { DEFAULT_ONION_TINTS, ghostStyle, type OnionTints } from "./onion";

export interface GlCompositorOptions {
  /** Most frame-layer textures kept on the GPU (2 MB each at 1080p). */
  maxTextures?: number;
  maxPhotos?: number;
  onionTints?: OnionTints;
}

export interface GlCompositor extends Compositor {
  /** Frame-layer textures currently on the GPU (tests and the stats overlay). */
  textureCount(): number;
}

const VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// Modes: 0 exact frame, 1 ghost ink, 2 ink overlay, 3 photo overlay, 4 backdrop only.
const FS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform ivec2 u_size;
uniform usampler2D u_l0;
uniform usampler2D u_l1;
uniform usampler2D u_l2;
uniform sampler2D u_pal;
uniform sampler2D u_photo;
uniform ivec2 u_photoSize;
uniform int u_usePhoto;
uniform int u_mode;
uniform float u_alpha;
uniform vec3 u_tint;
uniform float u_tintAmt;
out vec4 o;
vec3 pal(uint i) { return texelFetch(u_pal, ivec2(int(i), 0), 0).rgb; }
bool inPhoto(ivec2 p) { return p.x < u_photoSize.x && p.y < u_photoSize.y; }
void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), u_size.y - 1 - int(gl_FragCoord.y));
  uint a = texelFetch(u_l0, p, 0).r;
  uint b = texelFetch(u_l1, p, 0).r;
  uint c = texelFetch(u_l2, p, 0).r;
  uint top = c != 0u ? c : (b != 0u ? b : a);
  if (u_mode == 3) {
    if (!inPhoto(p)) discard;
    o = vec4(texelFetch(u_photo, p, 0).rgb, u_alpha);
    return;
  }
  if (u_mode == 1) {
    if (top == 0u) discard;
    o = vec4(mix(pal(top), u_tint, u_tintAmt), u_alpha);
    return;
  }
  if (u_mode == 2) {
    if (top == 0u) discard;
    o = vec4(pal(top), 1.0);
    return;
  }
  vec3 col = pal(0u);
  if (u_usePhoto == 1 && inPhoto(p)) col = texelFetch(u_photo, p, 0).rgb;
  if (u_mode == 0 && top != 0u) col = pal(top);
  o = vec4(col, 1.0);
}`;

interface TexEntry {
  tex: WebGLTexture;
  bmp: InkBitmap;
}
interface PhotoEntry {
  tex: WebGLTexture;
  w: number;
  h: number;
}

function isPixels(p: PhotoImage): p is PhotoPixels {
  return (p as PhotoPixels).data !== undefined;
}

export function createGlCompositor(gl: WebGL2RenderingContext, canvas: { width: number; height: number }, w: number, h: number, opts: GlCompositorOptions = {}): GlCompositor {
  const maxTextures = opts.maxTextures ?? 64;
  const maxPhotos = opts.maxPhotos ?? 8;
  const tints = opts.onionTints ?? DEFAULT_ONION_TINTS;

  let paper = "#ffffff";
  let inks: readonly string[] = [];
  let curPaper = "";
  let disposed = false;
  let lost = false;

  let program: WebGLProgram | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let palTex: WebGLTexture | null = null;
  let emptyTex: WebGLTexture | null = null;
  let loc: Record<string, WebGLUniformLocation | null> = {};
  let textures = new Map<string, TexEntry>(); // insertion order = LRU, oldest first
  let used = new Set<string>();
  let photos = new Map<object, PhotoEntry>(); // insertion order = LRU
  let cpu: Compositor | null = null;

  function compile(type: number, src: string): WebGLShader {
    const s = gl.createShader(type);
    if (!s) throw new Error("Couldn't create a shader");
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader error: ${gl.getShaderInfoLog(s) ?? "unknown"}`);
    return s;
  }

  function nearest(): void {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  function init(): void {
    const prog = gl.createProgram();
    if (!prog) throw new Error("Couldn't create a program");
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program error: ${gl.getProgramInfoLog(prog) ?? "unknown"}`);
    program = prog;
    gl.useProgram(prog);
    loc = {};
    for (const n of ["u_size", "u_l0", "u_l1", "u_l2", "u_pal", "u_photo", "u_photoSize", "u_usePhoto", "u_mode", "u_alpha", "u_tint", "u_tintAmt"]) loc[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(loc.u_l0 ?? null, 0);
    gl.uniform1i(loc.u_l1 ?? null, 1);
    gl.uniform1i(loc.u_l2 ?? null, 2);
    gl.uniform1i(loc.u_pal ?? null, 3);
    gl.uniform1i(loc.u_photo ?? null, 4);
    gl.uniform2i(loc.u_size ?? null, w, h);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.disable(gl.DEPTH_TEST);

    emptyTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(1));
    nearest();

    palTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, palTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 17, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, paletteBytes(paper));
    nearest();
    curPaper = paper;
    textures = new Map();
    photos = new Map();
  }

  function paletteBytes(p: string): Uint8Array {
    const out = new Uint8Array(17 * 4);
    const put = (i: number, hex: string): void => {
      const [r, g, b] = parseHex(hex);
      out[i * 4] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = 255;
    };
    put(0, p);
    for (let i = 0; i < 16; i++) put(i + 1, inks[i] ?? "#000000");
    return out;
  }

  function evictTextures(): void {
    if (textures.size <= maxTextures) return;
    for (const [k, e] of textures) {
      if (textures.size <= maxTextures) break;
      if (used.has(k)) continue;
      gl.deleteTexture(e.tex);
      textures.delete(k);
    }
  }

  function uploadFull(tex: WebGLTexture, bmp: InkBitmap): void {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, bmp.w, bmp.h, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, bmp.data);
    nearest();
  }

  /** The layer's texture, uploading the whole bitmap the first time (or when the bitmap object changed). */
  function ensure(frame: string, layer: LayerId, bmp: InkBitmap): WebGLTexture {
    const k = `${frame}/${layer}`;
    used.add(k);
    const e = textures.get(k);
    if (e && e.bmp === bmp) {
      textures.delete(k);
      textures.set(k, e);
      return e.tex;
    }
    if (e) {
      uploadFull(e.tex, bmp);
      e.bmp = bmp;
      textures.delete(k);
      textures.set(k, e);
      return e.tex;
    }
    const tex = gl.createTexture();
    if (!tex) throw new Error("Couldn't create a texture");
    uploadFull(tex, bmp);
    textures.set(k, { tex, bmp });
    evictTextures();
    return tex;
  }

  function photoTexture(img: PhotoImage): PhotoEntry {
    const key = img as object;
    const have = photos.get(key);
    if (have) {
      photos.delete(key);
      photos.set(key, have);
      return have;
    }
    const tex = gl.createTexture();
    if (!tex) throw new Error("Couldn't create a texture");
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    let pw: number;
    let ph: number;
    if (isPixels(img)) {
      pw = img.w;
      ph = img.h;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.data);
    } else {
      pw = img.width;
      ph = img.height;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    }
    nearest();
    const entry = { tex, w: pw, h: ph };
    photos.set(key, entry);
    while (photos.size > maxPhotos) {
      const oldest = photos.entries().next().value as [object, PhotoEntry] | undefined;
      if (!oldest) break;
      gl.deleteTexture(oldest[1].tex);
      photos.delete(oldest[0]);
    }
    return entry;
  }

  function bindLayers(f: ComposeFrame): void {
    for (let i = 0; i < 3; i++) {
      const l = f.layers[i];
      const tex = !l || l.hidden || !l.bitmap ? emptyTex : ensure(f.id, l.id, l.bitmap);
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    }
  }

  function bindPhoto(img: PhotoImage): void {
    const p = photoTexture(img);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, p.tex);
    gl.uniform2i(loc.u_photoSize ?? null, p.w, p.h);
  }

  function pass(mode: number, o: { alpha?: number; tint?: [number, number, number] | null; usePhoto?: boolean } = {}): void {
    gl.uniform1i(loc.u_mode ?? null, mode);
    gl.uniform1i(loc.u_usePhoto ?? null, o.usePhoto ? 1 : 0);
    gl.uniform1f(loc.u_alpha ?? null, o.alpha ?? 1);
    const t = o.tint ?? null;
    gl.uniform3f(loc.u_tint ?? null, t ? t[0] : 0, t ? t[1] : 0, t ? t[2] : 0);
    gl.uniform1f(loc.u_tintAmt ?? null, t ? 0.4 : 0);
    if (mode === 1 || mode === 3) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function setPaper(p: string): void {
    if (p === curPaper) return;
    const [r, g, b] = parseHex(p);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, palTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, 255]));
    curPaper = p;
  }

  function prepareDraw(): void {
    used = new Set();
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  const onLost = (e: Event): void => {
    e.preventDefault();
    lost = true;
  };
  const onRestored = (): void => {
    lost = false;
    init();
  };
  const target = canvas as unknown as { addEventListener?: (t: string, fn: (e: Event) => void) => void; removeEventListener?: (t: string, fn: (e: Event) => void) => void };
  target.addEventListener?.("webglcontextlost", onLost);
  target.addEventListener?.("webglcontextrestored", onRestored);

  init();

  return {
    setPalette(p, i) {
      paper = p;
      inks = [...i];
      cpu?.setPalette(p, i);
      if (disposed || lost) return;
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, palTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 17, 1, gl.RGBA, gl.UNSIGNED_BYTE, paletteBytes(p));
      curPaper = p;
    },

    drawFrame(targetName: "stage" | "desk", f: ComposeFrame, onion?: OnionFrames) {
      if (disposed || lost) return;
      prepareDraw();
      setPaper(f.paper || paper);
      if (targetName === "stage") {
        bindLayers(f);
        if (f.photo) bindPhoto(f.photo);
        pass(0, { usePhoto: Boolean(f.photo) });
        evictTextures();
        return;
      }
      // Desk: backdrop, guide, ghosts (farthest first), then the exact ink on top.
      bindLayers(f);
      if (f.photo) bindPhoto(f.photo);
      pass(4, { usePhoto: Boolean(f.photo) });
      if (f.guide && f.guideOpacity > 0) {
        bindPhoto(f.guide);
        pass(3, { alpha: Math.min(1, f.guideOpacity) });
      }
      if (onion && onion.frames.length > 0) {
        const order = [...onion.frames].sort((a, b) => b.distance - a.distance);
        for (const g of order) {
          const st = ghostStyle(g.side, g.distance, onion.opacity, onion.tint, tints);
          if (st.alpha <= 0) continue;
          if (onion.photos && g.frame.photo) {
            bindPhoto(g.frame.photo);
            pass(3, { alpha: st.photoAlpha });
          }
          bindLayers(g.frame);
          pass(1, { alpha: st.alpha, tint: st.tint });
        }
        bindLayers(f);
      }
      pass(2);
      evictTextures();
    },

    uploadRect(frame, layer, bmp, x, y, rw, rh) {
      if (disposed || lost) return;
      const k = `${frame}/${layer}`;
      const e = textures.get(k);
      if (!e || e.bmp !== bmp) {
        // Nothing on the GPU for this bitmap yet: one full upload, which includes the rect.
        used = new Set();
        ensure(frame, layer, bmp);
        evictTextures();
        return;
      }
      const x0 = Math.max(0, x);
      const y0 = Math.max(0, y);
      const x1 = Math.min(bmp.w, x + rw);
      const y1 = Math.min(bmp.h, y + rh);
      if (x1 <= x0 || y1 <= y0) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, e.tex);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, bmp.w);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0, y1 - y0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, bmp.data);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    },

    readThumb(f, width) {
      // Thumbnails use the exact CPU reference (and its nearest-neighbour downscale).
      if (!cpu) {
        cpu = createCpuCompositor({ width: w, height: h, present: () => undefined });
        cpu.setPalette(paper, inks);
      }
      return cpu.readThumb(f, width);
    },

    textureCount: () => textures.size,

    dispose() {
      if (disposed) return;
      disposed = true;
      target.removeEventListener?.("webglcontextlost", onLost);
      target.removeEventListener?.("webglcontextrestored", onRestored);
      cpu?.dispose();
      if (!lost) {
        for (const e of textures.values()) gl.deleteTexture(e.tex);
        for (const e of photos.values()) gl.deleteTexture(e.tex);
        gl.deleteTexture(palTex);
        gl.deleteTexture(emptyTex);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
      }
      textures.clear();
      photos.clear();
    },
  };
}

/**
 * The compositor for a canvas of the flipbook's size: WebGL2 when available,
 * else the CPU one (`gl: false`; the UI shows its note when the size is above HD).
 */
export const createCompositor: CreateCompositor = (canvas, width, height) => {
  canvas.width = width;
  canvas.height = height;
  let ctx: WebGL2RenderingContext | null = null;
  try {
    ctx = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
  } catch {
    ctx = null;
  }
  if (ctx) {
    try {
      return { compositor: createGlCompositor(ctx, canvas, width, height), gl: true };
    } catch {
      // A broken driver: fall back to the CPU compositor.
    }
  }
  return { compositor: createCpuCompositor({ width, height, stage: canvas, desk: canvas }), gl: false };
};
