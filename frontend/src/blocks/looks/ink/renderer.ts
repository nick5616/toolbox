/**
 * Horizon's landscape on a canvas.
 *
 *   const ink = createInk(canvas, { tone: "day" });
 *   ink.resize(cssWidth, cssHeight, devicePixelRatio);
 *   ink.setScene(scene);                    // any change to the music: a new object
 *   ink.setView({ from: 0, to: scene.bars }); // continuous zoom, down to 8 bars
 *   ink.render({ playhead: bar, time });    // cheap: the painting is cached
 *   ink.hit(x, y);                          // what's under the pointer (CSS px)
 *   ink.dispose();
 *
 * The painting is a pure function of (scene, view, size, tone): the washes are
 * WebGL2 shaders, the brushwork Canvas2D. Without WebGL2 the washes are flat
 * gradients (the reduced path). `render` only repaints when scene, view or size
 * changed; the travelling light is composited on top.
 */
import { canvas2d, fullscreen, Program, tryGL } from "../common/gl";
import { clamp, rgba, seedOf } from "../common/rand";
import { barAt, colAt, hitInk, layoutInk, topAt, xOf, type InkLayout, type RangeLayer } from "./layout";
import { pigmentOf, SILK } from "./pigments";
import { MIST_FS, PAPER_FS, RANGE_FS, VS } from "./shaders";
import * as draw from "./strokes";
import type { InkCover, InkFrame, InkHit, InkScene, InkTone, InkView } from "./types";

export interface InkOptions {
  tone?: InkTone;
  reducedMotion?: boolean;
  /** Force the Canvas2D washes (tests of the reduced path). */
  flat?: boolean;
}

/** A cover's side as a texture. The shaders' mip levels are worked out from this. */
const ART_PX = 384;

/** The cover to ghost in the sky: only when the whole piece is one song's. */
export function soleCover(scene: InkScene): InkCover | undefined {
  const first = scene.parts[0]?.cover;
  return first && scene.parts.every((p) => p.cover?.key === first.key) ? first : undefined;
}

/** Columns the washes are laid out in; also the widest one GL tile. */
const MAX_COLS = 2048;

interface Washes {
  canvas: HTMLCanvasElement;
  paint(l: InkLayout, scene: InkScene, tone: InkTone, dpr: number, time: number, pan: number): void;
  dispose(): void;
}

function glWashes(): Washes | null {
  const canvas = document.createElement("canvas");
  const gl = tryGL(canvas);
  if (!gl) return null;
  const quad = fullscreen(gl);
  const paper = new Program(gl, VS, PAPER_FS);
  const range = new Program(gl, VS, RANGE_FS);
  const mist = new Program(gl, VS, MIST_FS);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // Each cover is uploaded once, small, and let go when its song leaves the picture.
  const covers = new Map<string, WebGLTexture>();
  const upload = (cover: InkCover): WebGLTexture => {
    let t = covers.get(cover.key);
    if (t) return t;
    const small = canvas2d(ART_PX, ART_PX);
    small.g.imageSmoothingQuality = "high";
    small.g.drawImage(cover.image, 0, 0, ART_PX, ART_PX);
    t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, small.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    covers.set(cover.key, t);
    return t;
  };
  const art = (p: Program, cover: InkCover | undefined) => {
    p.i1("uArt", 1).f1("uArtOn", cover ? 1 : 0);
    if (!cover) return;
    const t = upload(cover);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t);
  };
  return {
    canvas,
    paint(l, scene, tone, dpr, time, pan) {
      const W = Math.round(l.w * dpr);
      const H = Math.round(l.h * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      gl.viewport(0, 0, W, H);
      const silk = SILK[tone];
      const common = (p: Program) => p.use().f2("uRes", l.w, l.h).f1("uDpr", dpr).f1("uU", l.u).f1("uPan", pan).f1("uTime", time).f3("uSilk", silk);
      const used = new Set(scene.parts.map((p) => p.cover?.key));
      for (const [key, t] of covers)
        if (!used.has(key)) {
          gl.deleteTexture(t);
          covers.delete(key);
        }
      gl.disable(gl.BLEND);
      art(common(paper), soleCover(scene));
      paper.f4("uDisc", l.pin?.x ?? 0, l.pin?.y ?? 0, l.pin?.r ?? 0, l.pin ? 1 : 0);
      quad.draw();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const data = new Float32Array(l.cols * 2 * 4);
      const n = l.ranges.length;
      l.ranges.forEach((r, i) => {
        for (let c = 0; c < l.cols; c++) {
          data[c * 4] = (r.crest[0] as Float32Array)[c] as number;
          data[c * 4 + 1] = (r.crest[1] as Float32Array)[c] as number;
          data[c * 4 + 2] = (r.crest[2] as Float32Array)[c] as number;
          data[c * 4 + 3] = r.mask[c] as number;
          const o = (l.cols + c) * 4;
          data[o] = r.pale[c] as number;
          data[o + 1] = r.lush[c] as number;
          data[o + 2] = r.flat[c] as number;
          data[o + 3] = r.wet[c] as number;
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, l.cols, 2, 0, gl.RGBA, gl.FLOAT, data);
        const pig = pigmentOf(r.part.pigment);
        const seed = (seedOf(r.part.id, scene.seed) % 997) / 31;
        const far = n <= 1 ? 0 : 1 - i / (n - 1);
        common(range)
          .i1("uData", 0)
          .f1("uBase", r.base)
          .f1("uAmp", r.amp)
          .f1("uSeed", seed)
          .f1("uKind", r.part.role === "mist" ? 1 : 0)
          .f1("uCols", l.cols)
          .f1("uFar", far * (n > 2 ? 1 : 0.4))
          .f3("uTop", pig.top)
          .f3("uMid", pig.mid)
          .f3("uFoot", pig.foot)
          .f1("uBarPx", l.pxPerBar);
        art(range, r.part.cover);
        quad.draw();
        common(mist)
          .f1("uBase", r.base)
          .f1("uAmp", r.amp)
          .f1("uSeed", seed)
          .f1("uStrength", i === n - 1 ? 0.42 : n > 6 ? 0.55 : 0.85);
        quad.draw();
      });
    },
    dispose() {
      paper.dispose();
      range.dispose();
      mist.dispose();
      gl.deleteTexture(tex);
      for (const t of covers.values()) gl.deleteTexture(t);
      covers.clear();
      quad.dispose();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/** The reduced path: paper and graded silhouettes. */
function flatWashes(): Washes {
  const canvas = document.createElement("canvas");
  return {
    canvas,
    paint(l, _scene, tone, dpr) {
      canvas.width = Math.round(l.w * dpr);
      canvas.height = Math.round(l.h * dpr);
      const g = canvas.getContext("2d") as CanvasRenderingContext2D;
      g.scale(dpr, dpr);
      g.fillStyle = rgba(SILK[tone], 1);
      g.fillRect(0, 0, l.w, l.h);
      if (l.pin) {
        g.fillStyle = "#cf9f3e";
        g.beginPath();
        g.arc(l.pin.x, l.pin.y, l.pin.r, 0, Math.PI * 2);
        g.fill();
      }
      const dx = l.w / l.cols;
      for (const r of l.ranges) {
        const pig = pigmentOf(r.part.pigment);
        for (let k = 0; k < 3; k++) {
          const q = g.createLinearGradient(0, r.base - r.amp, 0, r.base);
          q.addColorStop(0, rgba(pig.top, 0.9));
          q.addColorStop(0.5, rgba(pig.mid, 0.72));
          q.addColorStop(1, rgba(pig.foot, 0));
          g.fillStyle = q;
          g.beginPath();
          g.moveTo(0, r.base);
          for (let c = 0; c < l.cols; c++) g.lineTo((c + 0.5) * dx, (r.mask[c] as number) > 0.3 ? ((r.crest[k] as Float32Array)[c] as number) : r.base);
          g.lineTo(l.w, r.base);
          g.fill();
        }
      }
    },
    dispose() {},
  };
}

/** Paints one whole picture into `g` (already scaled to CSS px). */
function paintInk(g: CanvasRenderingContext2D, washes: Washes, scene: InkScene, view: InkView, w: number, h: number, dpr: number, tone: InkTone, time: number): InkLayout {
  const cols = Math.max(64, Math.min(MAX_COLS, Math.round(w * Math.min(dpr, 1.5))));
  const l = layoutInk(scene, view, w, h, cols);
  washes.paint(l, scene, tone, dpr, time, l.view.from * l.pxPerBar);
  g.drawImage(washes.canvas, 0, 0, w, h);
  const n = l.ranges.length;
  draw.drawHorizonStroke(g, l, scene);
  draw.drawPlots(g, l, scene, tone);
  draw.drawWater(g, l, scene, tone);
  // Growth and stage strokes go far to near so nearer ridges' trees sit in front.
  l.ranges.forEach((r, i) => {
    draw.drawGrowth(g, l, scene, occluded(l, r, i), n <= 1 ? 0 : 1 - i / (n - 1));
    draw.drawStages(g, l, scene, r);
  });
  for (const p of l.others) if (p.role === "stones") draw.drawHits(g, l, scene, p);
  for (const p of l.others) if (p.role === "reeds") draw.drawReeds(g, l, scene, p);
  draw.drawPaths(g, l, scene);
  draw.drawGhosts(g, l, scene);
  for (const t of l.threads) draw.drawThread(g, l, t.y, t.width, seedOf(t.part.id, scene.seed));
  for (const p of l.others) if (p.role === "birds") draw.drawHits(g, l, scene, p);
  const sealX = xOf(l, scene.bars) - 40 * l.u;
  if (sealX > 0 && sealX < l.w) draw.drawSeal(g, sealX, h * 0.09, 25 * l.u, scene.seed);
  return l;
}

/** A copy of a range whose mask is 0 where a nearer mountain hides its ridge. */
function occluded(l: InkLayout, r: RangeLayer, i: number): RangeLayer {
  const mask = r.mask.slice();
  for (let j = i + 1; j < l.ranges.length; j++) {
    const near = l.ranges[j] as RangeLayer;
    for (let c = 0; c < l.cols; c++) {
      if ((near.mask[c] as number) > 0.5 && topAt(near, c) < (r.crest[0] as Float32Array)[c]! + 18 * l.u) mask[c] = 0;
    }
  }
  return { ...r, mask };
}

export function createInk(canvas: HTMLCanvasElement, opts: InkOptions = {}) {
  let tone: InkTone = opts.tone ?? "day";
  const washes = (opts.flat ? null : glWashes()) ?? flatWashes();
  const g = canvas.getContext("2d") as CanvasRenderingContext2D;
  let cache = canvas2d(1, 1);
  let w = 1;
  let h = 1;
  let dpr = 1;
  let scene: InkScene = { bars: 8, parts: [], blocks: [], seed: 1 };
  let view: InkView = { from: 0, to: 8 };
  let layout: InkLayout | null = null;
  let dirty = true;

  const build = (): InkLayout => {
    if (!dirty && layout) return layout;
    if (cache.canvas.width !== canvas.width || cache.canvas.height !== canvas.height) cache = canvas2d(canvas.width, canvas.height);
    cache.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout = paintInk(cache.g, washes, scene, view, w, h, dpr, tone, 0);
    dirty = false;
    return layout;
  };

  return {
    setScene(next: InkScene) {
      if (next !== scene) dirty = true;
      scene = next;
    },
    /** Zoom and pan. Any span of 0.25 bars and up. */
    setView(next: InkView) {
      if (next.from !== view.from || next.to !== view.to) dirty = true;
      view = { ...next };
    },
    setTone(next: InkTone) {
      if (next !== tone) dirty = true;
      tone = next;
    },
    resize(width: number, height: number, ratio = 1) {
      w = Math.max(1, width);
      h = Math.max(1, height);
      dpr = ratio;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      dirty = true;
    },
    render(frame: InkFrame = {}) {
      const l = build();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(cache.canvas, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (frame.hover) drawHover(g, l, frame.hover);
      if (frame.playhead !== undefined) drawLight(g, l, xOf(l, frame.playhead), opts.reducedMotion ? 0 : (frame.time ?? 0));
    },
    hit(x: number, y: number): InkHit {
      return hitInk(build(), scene, x, y);
    },
    barAt: (x: number): number => barAt(build(), x),
    xOf: (bar: number): number => xOf(build(), bar),
    layout: build,
    dispose() {
      washes.dispose();
      dirty = true;
      layout = null;
    },
  };
}

export type InkRenderer = ReturnType<typeof createInk>;

function drawHover(g: CanvasRenderingContext2D, l: InkLayout, id: string) {
  const r = l.ranges.find((x) => x.part.id === id);
  const t = l.threads.find((x) => x.part.id === id);
  g.save();
  g.strokeStyle = "rgba(214,164,58,.95)";
  g.lineWidth = 2 * l.u;
  g.lineJoin = "round";
  const dx = l.w / l.cols;
  const trace = (y: (c: number) => number, on: (c: number) => boolean) => {
    g.beginPath();
    let pen = false;
    for (let c = 0; c < l.cols; c++) {
      if (!on(c)) {
        pen = false;
        continue;
      }
      if (pen) g.lineTo((c + 0.5) * dx, y(c));
      else g.moveTo((c + 0.5) * dx, y(c));
      pen = true;
    }
    g.stroke();
  };
  if (r) trace((c) => topAt(r, c) - 2 * l.u, (c) => (r.mask[c] as number) > 0.5);
  if (t) trace((c) => (t.y[c] as number) - 11 * l.u, (c) => (t.width[c] as number) > 0.05);
  g.restore();
}

/** The playhead: a walker's lantern on the water and the warm light it throws up the hills. */
function drawLight(g: CanvasRenderingContext2D, l: InkLayout, x: number, time: number) {
  const u = l.u;
  if (x < -120 * u || x > l.w + 120 * u) return;
  g.save();
  g.globalCompositeOperation = "soft-light";
  const wide = g.createLinearGradient(x - 130 * u, 0, x + 70 * u, 0);
  wide.addColorStop(0, "rgba(255,214,120,0)");
  wide.addColorStop(0.65, "rgba(255,226,150,.8)");
  wide.addColorStop(1, "rgba(255,214,120,0)");
  g.fillStyle = wide;
  g.fillRect(x - 130 * u, 0, 200 * u, l.h);
  g.globalCompositeOperation = "source-over";
  const thin = g.createLinearGradient(0, 0, 0, l.water);
  thin.addColorStop(0, "rgba(255,247,220,0)");
  thin.addColorStop(1, "rgba(255,236,190,.42)");
  g.fillStyle = thin;
  g.fillRect(x - 0.7 * u, 0, 1.4 * u, l.water + 10 * u);
  const y = l.water + 24 * u + Math.sin(time * 2.1) * 1.4 * u;
  const glow = g.createRadialGradient(x + 7 * u, y - 14 * u, 0, x + 7 * u, y - 14 * u, 34 * u);
  glow.addColorStop(0, "rgba(255,206,110,.75)");
  glow.addColorStop(1, "rgba(255,206,110,0)");
  g.fillStyle = glow;
  g.fillRect(x - 30 * u, y - 50 * u, 76 * u, 72 * u);
  draw.brush(g, x - 24 * u, y - 4 * u, x, y + 9 * u, x + 26 * u, y - 6 * u, 7 * u, "rgba(24,20,16,.94)", 0.1);
  draw.brush(g, x - 5 * u, y - 1 * u, x - 6 * u, y - 10 * u, x - 4 * u, y - 17 * u, 5.5 * u, "rgba(24,20,16,.94)", 0.2);
  g.fillStyle = "rgba(24,20,16,.94)";
  g.beginPath();
  g.ellipse(x - 4 * u, y - 19 * u, 5.5 * u, 2.2 * u, 0, 0, Math.PI * 2);
  g.fill();
  draw.brush(g, x - 4 * u, y - 13 * u, x + 3 * u, y - 18 * u, x + 8 * u, y - 19 * u, 1.3 * u, "rgba(24,20,16,.9)", 0);
  g.fillStyle = "#ffd57a";
  g.beginPath();
  g.ellipse(x + 8 * u, y - 14.5 * u, 2.8 * u, 3.8 * u, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "rgba(255,214,130,.55)";
  g.lineWidth = 1.2 * u;
  for (let i = 0; i < 4; i++) {
    const yy = y + (8 + i * 6) * u;
    const half = (9 - i * 1.7) * u * (1 + 0.25 * Math.sin(time * 3 + i));
    g.beginPath();
    g.moveTo(x + 8 * u - half, yy);
    g.lineTo(x + 8 * u + half, yy);
    g.stroke();
  }
  g.restore();
}

export interface StillOptions {
  width: number;
  height: number;
  view?: InkView;
  tone?: InkTone;
  time?: number;
  /** A silk mount with a thin gold rule around the painting. */
  mount?: boolean;
  flat?: boolean;
}

/** A still at any size (a long print, a square cover). Deterministic. Caller owns the canvas. */
export function renderInkStill(scene: InkScene, o: StillOptions): HTMLCanvasElement {
  const out = canvas2d(o.width, o.height);
  const g = out.g;
  const tone = o.tone ?? "day";
  const view = o.view ?? { from: -0.5, to: scene.bars + 0.5 };
  const m = o.mount ? Math.round(Math.min(o.width, o.height) * 0.055) : 0;
  const W = o.width - 2 * m;
  const H = o.height - 2 * m;
  // Lay out at a design height of 720 and let the pixel ratio carry the size.
  const ratio = H / 720;
  const washes = (o.flat ? null : glWashes()) ?? flatWashes();
  const cssW = W / ratio;
  const tile = Math.ceil(cssW / Math.ceil(W / 3600));
  const span = view.to - view.from;
  for (let x = 0; x < cssW - 0.5; x += tile) {
    const part = canvas2d(Math.round(tile * ratio), H);
    part.g.setTransform(ratio, 0, 0, ratio, 0, 0);
    paintInk(part.g, washes, scene, { from: view.from + (x / cssW) * span, to: view.from + ((x + tile) / cssW) * span }, tile, 720, ratio, tone, o.time ?? 0);
    g.drawImage(part.canvas, m + Math.round(x * ratio), m);
  }
  washes.dispose();
  if (m) {
    g.fillStyle = tone === "day" ? "#39434a" : "#1d2226";
    g.fillRect(0, 0, o.width, m);
    g.fillRect(0, o.height - m, o.width, m);
    g.fillRect(0, m, m, H);
    g.fillRect(o.width - m, m, m, H);
    g.strokeStyle = "#b9944e";
    g.lineWidth = Math.max(1, m * 0.06);
    g.strokeRect(m - m * 0.14, m - m * 0.14, W + m * 0.28, H + m * 0.28);
  }
  return out.canvas;
}

/**
 * The frame at `t` seconds of a slow looping video: the eye drifts along the
 * scroll and back while the lantern walks it. Seamless: t = 0 and t = loop match.
 */
export function inkLoopView(t: number, loopSeconds: number, bars: number, aspect: number): { view: InkView; playhead: number } {
  const phase = (((t / loopSeconds) % 1) + 1) % 1;
  const span = clamp(aspect * 15, 8, Math.max(8, bars));
  const travel = Math.max(0, bars - span);
  const at = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  return { view: { from: at * travel - 0.25, to: at * travel + span + 0.25 }, playhead: at * bars };
}

export function inkFrameAt(r: InkRenderer, scene: InkScene, t: number, loopSeconds: number, width: number, height: number): void {
  const f = inkLoopView(t, loopSeconds, scene.bars, width / height);
  r.setScene(scene);
  r.setView(f.view);
  r.render({ playhead: f.playhead, time: t });
}

export { colAt };
