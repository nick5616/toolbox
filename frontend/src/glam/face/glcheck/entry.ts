/**
 * GL check of the glam face passes (dev only; run by glcheck.test.ts with TOOLBOX_GL_CHECK=1, see run.mjs):
 * bundled by build.mjs and run in headless Edge (WebGL2 on SwiftShader). `__run` renders every pass and style on a
 * mannequin drawn from the canonical mesh (identity cases must be bit-exact, no GL errors); `__parity` runs the GLSL
 * colour functions on random inputs against glam/math/*.ts.
 */
import { Fullscreen, Target, createContext } from "../../../viz/gl/core";
import { postDef } from "../../../viz/post/registry";
import "../../../viz/post/glamshape";
import "../../../viz/post/glamskin";
import "../../../viz/post/glamhair";
import "../../../viz/post/glammakeup";
import "../../../viz/post/glameyes";
import "../../../viz/post/glampaint";
import { bindAux } from "../../../viz/edit/clipAux";
import { syntheticFace } from "../../../glam/face/testing";
import { buildWarps, forwardPoints } from "../../../glam/face/warp";
import { payloadString } from "../../../glam/payload";
import { CANONICAL_POSITIONS, TRIANGLES } from "../../../glam/face/mesh";
import * as R from "../../../glam/face/regions";
import type { PassFace } from "../../../glam/types";
import { encodeF32 } from "../../../glam/payload";
import * as G from "../glsl";
import { PASS_HEAD } from "../../../viz/post/pass";
import { Program } from "../../../viz/gl/core";
import { FULLSCREEN_VS } from "../../../viz/gl/core";
import { linearToOklab, oklabToLinear, type Vec3 } from "../../math/color";
import { blushLab, lipLab, lipSpec, shadowWeight } from "../../math/makeup";
import { hairLab, hairShine } from "../../math/hair";
import { irisSolid, irisTint, whitesLab } from "../../math/eyes";
import { paintMatte } from "../../math/paint";
import { skinPixel } from "../../math/skin";

void CANONICAL_POSITIONS;
const W = 640, H = 640;

function mannequin(pts: Float32Array): { photo: HTMLCanvasElement; parts: HTMLCanvasElement } {
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    return c;
  };
  const photo = mk(), parts = mk();
  const c = photo.getContext("2d") as CanvasRenderingContext2D;
  const p = parts.getContext("2d") as CanvasRenderingContext2D;
  const X = (i: number) => pts[i * 2]! * W, Y = (i: number) => pts[i * 2 + 1]! * H;
  c.fillStyle = "#9db4c9";
  c.fillRect(0, 0, W, H);
  p.fillStyle = "#000";
  p.fillRect(0, 0, W, H);
  const cx = X(1), top = Y(10), chin = Y(152);
  // hair behind the head, body below
  c.fillStyle = "#3a2518";
  c.beginPath();
  c.ellipse(cx, (top + chin) / 2 - 20, 150, 200, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#4b6d9a";
  c.fillRect(cx - 190, chin + 40, 380, H);
  c.fillStyle = "#c58f72";
  c.fillRect(cx - 40, chin - 20, 80, 80);
  p.fillStyle = "rgb(255,0,255)";
  p.beginPath();
  p.ellipse(cx, (top + chin) / 2 - 20, 150, 200, 0, 0, Math.PI * 2);
  p.fill();
  p.fillStyle = "rgb(0,128,255)";
  p.fillRect(cx - 190, chin + 40, 380, H);
  p.fillRect(cx - 40, chin - 20, 80, 80);
  p.fillStyle = "rgb(0,128,255)";
  p.fillRect(cx - 40, chin - 20, 80, 80);
  // face skin
  c.fillStyle = "#d9a389";
  c.strokeStyle = "#d9a389";
  c.lineWidth = 1.5;
  for (let t = 0; t < TRIANGLES.length; t += 3) {
    c.beginPath();
    for (let k = 0; k < 3; k++) {
      const v = TRIANGLES[t + k]!;
      if (k === 0) c.moveTo(X(v), Y(v));
      else c.lineTo(X(v), Y(v));
    }
    c.closePath();
    c.fill();
    c.stroke();
  }
  // pores: deterministic noise over the skin (so the smoothing has something to do)
  const img = c.getImageData(0, 0, W, H);
  let seed = 99;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const n = ((seed >>> 8) % 17) - 8;
    if (img.data[i] === 0xd9 || Math.abs((img.data[i] as number) - 0xd9) < 4) {
      img.data[i] = (img.data[i] as number) + n;
      img.data[i + 1] = (img.data[i + 1] as number) + n;
      img.data[i + 2] = (img.data[i + 2] as number) + n;
    }
  }
  c.putImageData(img, 0, 0);
  const poly = (ctx: CanvasRenderingContext2D, ids: readonly number[], fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ids.forEach((i, k) => (k === 0 ? ctx.moveTo(X(i), Y(i)) : ctx.lineTo(X(i), Y(i))));
    ctx.closePath();
    ctx.fill();
  };
  p.fillStyle = "rgb(0,255,255)";
  poly(p, R.FACE_OVAL, "rgb(0,255,255)");
  poly(c, R.LIPS_OUTER, "#b0605f");
  poly(c, R.LIPS_INNER, "#5a1f22");
  poly(c, R.EYE_RIGHT, "#f4f1ec");
  poly(c, R.EYE_LEFT, "#f4f1ec");
  poly(c, R.BROW_RIGHT, "#3a2518");
  poly(c, R.BROW_LEFT, "#3a2518");
  for (const [ci, ring] of [[468, [469, 470, 471, 472]], [473, [474, 475, 476, 477]]] as const) {
    const r = Math.hypot(X(ci) - X(ring[0]), Y(ci) - Y(ring[0]));
    c.save();
    c.beginPath();
    c.arc(X(ci), Y(ci), r, 0, Math.PI * 2);
    c.fillStyle = "#6b4a2e";
    c.fill();
    c.beginPath();
    c.arc(X(ci), Y(ci), r * 0.4, 0, Math.PI * 2);
    c.fillStyle = "#120a06";
    c.fill();
    c.restore();
  }
  return { photo, parts };
}

function toTex(gl: WebGL2RenderingContext, cv: HTMLCanvasElement): WebGLTexture {
  const t = gl.createTexture() as WebGLTexture;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

const frame = (params: Record<string, unknown>) =>
  ({ tMs: 0, dtMs: 16, motionSec: 0, params, opacity: 1, palette: {}, analysis: {}, signals: {}, w: W, h: H, seed: 1, quality: "full", mode: "opaque", intensity: 1, integral: () => 0, beatIntegral: () => 0 }) as never;

declare global {
  interface Window {
    __run: (withPng: boolean) => Promise<unknown>;
    __parity: () => Promise<unknown>;
  }
}

window.__run = async (withPng: boolean) => {
  const out: Record<string, unknown> = {};
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const gl = createContext(canvas, { alpha: true });
  const fs = new Fullscreen(gl);
  const sf = syntheticFace({ aspect: 1, height: 0.46, cy: 0.47, yaw: 8, roll: -4 });
  const { photo, parts } = mannequin(sf.pts);
  const photoTex = toTex(gl, photo);
  const partsTex = toTex(gl, parts);
  const src = new Target(gl, W, H, true);
  // src ← photo (sRGB → linear, v up)
  const vs = `#version 300 es\nin vec2 a_pos; out vec2 uv; void main(){ uv = a_pos*0.5+0.5; gl_Position = vec4(a_pos,0.0,1.0);} `;
  const fsrc = `#version 300 es\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D t; vec3 lin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045,c)); } void main(){ vec3 c = texture(t, vec2(uv.x, 1.0-uv.y)).rgb; o = vec4(lin(c),1.0);} `;
  const fill = new Program(gl, vs, fsrc);
  src.bind();
  fill.use().tex("t", 0, photoTex);
  fs.draw();
  bindAux(gl, { parts: { tex: partsTex } });
  const ctx = { gl, fullscreen: fs, w: W, h: H, seed: 1 };

  const toPng = (t: Target): string => {
    t.bind();
    const px = new Float32Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, px);
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c2 = cv.getContext("2d") as CanvasRenderingContext2D;
    const img = c2.createImageData(W, H);
    const sr = (x: number) => Math.round(255 * Math.max(0, Math.min(1, x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)));
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = ((H - 1 - y) * W + x) * 4, j = (y * W + x) * 4;
        img.data[i] = sr(px[j]!);
        img.data[i + 1] = sr(px[j + 1]!);
        img.data[i + 2] = sr(px[j + 2]!);
        img.data[i + 3] = 255;
      }
    c2.putImageData(img, 0, 0);
    return cv.toDataURL("image/png");
  };
  const diff = (a: Target, b: Target): number => {
    const pa = new Float32Array(W * H * 4), pb = new Float32Array(W * H * 4);
    a.bind();
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, pa);
    b.bind();
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, pb);
    let m = 0;
    for (let i = 0; i < pa.length; i++) m = Math.max(m, Math.abs(pa[i]! - pb[i]!));
    return m;
  };

  const pass: PassFace = sf.pass;
  const base = { v: 1, aspect: 1, faces: [pass] };
  const run = (name: string, type: string, payload: unknown, amount = 1, input: Target = src) => {
    const def = postDef(type as never)!;
    const inst = def.create!(ctx as never);
    const dst = new Target(gl, W, H, true);
    const t0 = performance.now();
    inst.render(input, dst, frame({ layer: typeof payload === "string" ? payload : payloadString(payload as never), amount, rate: 1 }));
    gl.finish();
    const ms = performance.now() - t0;
    const err = gl.getError();
    const d = diff(dst, input);
    out[name] = { ms: Math.round(ms), glError: err, diffFromInput: d, png: withPng ? toPng(dst) : undefined };
    inst.dispose();
    return dst;
  };

  if (withPng) out.src = { png: toPng(src) };
  // identities
  for (const t of ["glamshape", "glamskin", "glamhair", "glammakeup", "glameyes", "glampaint"]) {
    run(`id-${t}-empty`, t, "{}");
    run(`id-${t}-amount0`, t, { ...base, warps: [[]], mirror: [null], skin: { smooth: 1, even: 1, glow: 1, keepTexture: 0.5, body: false }, contour: 0.5, highlight: null, hair: { color: "#ff0000", style: "solid", amount: 1, shine: 0 }, makeup: { lips: { color: "#ff0000", finish: "matte", amount: 1 } }, eyes: { sparkle: 1, brighten: 0.3 }, closed: [false], paint: [{ design: "freckles", colors: ["#8d5524"], finish: "matte", opacity: 1 }] }, 0);
  }
  // shape
  const shape = { eyes: 0.7, faceSlim: 0.6, lips: 0.5, nose: -0.4, cheeks: 0.4, chin: 0.3 };
  const ws = buildWarps(sf.face, shape, 1, 0.3);
  const shaped = run("shape", "glamshape", { ...base, warps: [ws], mirror: [null] });
  run("shape-mirror", "glamshape", { ...base, warps: [[]], mirror: [{ p: [sf.pts[1 * 2]!, 0.5], n: [1, 0], keep: "left" }] });
  // later passes get the warped points
  const wpts = forwardPoints(sf.pts, ws, 1);
  const wface: PassFace = { ...pass, pts: encodeF32(wpts) };
  const wbase = { v: 1, aspect: 1, faces: [wface] };
  const runS = (name: string, type: string, payload: unknown, amount = 1) => run(name, type, payload, amount, shaped);
  runS("skin", "glamskin", { ...wbase, skin: { smooth: 1, even: 0.8, glow: 0.8, keepTexture: 0.4, body: true }, contour: 0.6, highlight: { amount: 0.6, color: "#ffe9c8" } });
  runS("hair-solid", "glamhair", { ...wbase, hair: { color: "#e83e8c", style: "solid", amount: 1, shine: 0.7 } });
  runS("hair-ombre", "glamhair", { ...wbase, hair: { color: "#2b6cff", color2: "#ff5fd0", style: "ombre", amount: 1, shine: 0 } });
  runS("hair-rainbow", "glamhair", { ...wbase, hair: { color: "#fff", style: "rainbow", amount: 1, shine: 0.3 } });
  runS("hair-galaxy", "glamhair", { ...wbase, hair: { color: "#1a0b4a", color2: "#a24bff", style: "galaxy", amount: 1, shine: 0 } });
  runS("hair-highlights", "glamhair", { ...wbase, hair: { color: "#ffd27a", style: "highlights", amount: 1, shine: 0 } });
  runS("hair-roots", "glamhair", { ...wbase, hair: { color: "#ffb3d9", style: "roots", amount: 1, shine: 0 } });
  const mk = (m: unknown) => ({ ...wbase, makeup: m });
  runS("makeup-lips-matte", "glammakeup", mk({ lips: { color: "#d6204f", finish: "matte", amount: 1 } }));
  runS("makeup-lips-gloss", "glammakeup", mk({ lips: { color: "#ff6f91", finish: "gloss", amount: 1 } }));
  runS("makeup-lips-ombre", "glammakeup", mk({ lips: { color: "#ff3d6e", color2: "#ffb3c6", finish: "ombre", amount: 1 } }));
  runS("makeup-lips-shimmer", "glammakeup", mk({ lips: { color: "#c04dff", finish: "shimmer", amount: 1 } }));
  for (const pl of ["apple", "draped", "nose", "heart", "lifted"]) runS(`makeup-blush-${pl}`, "glammakeup", mk({ blush: { color: "#ff6d8a", placement: pl, amount: 1 } }));
  for (const st of ["wash", "smoky", "cut-crease", "halo", "graphic"]) runS(`makeup-shadow-${st}`, "glammakeup", mk({ shadow: { colors: ["#7a4bd6", "#e68cff", "#ffe0f7"], style: st, amount: 1, shimmer: 0.6 } }));
  for (const st of ["tight", "wing", "puppy", "cat", "graphic", "glitter"]) runS(`makeup-liner-${st}`, "glammakeup", mk({ liner: { color: "#14101a", style: st, amount: 1 } }));
  for (const st of ["natural", "doll", "spiky"]) runS(`makeup-lashes-${st}`, "glammakeup", mk({ lashes: { style: st, amount: 1 } }));
  runS("makeup-brows", "glammakeup", mk({ brows: { color: "#6b3b1e", fill: 1, lift: 0 } }));
  runS("makeup-all", "glammakeup", mk({ lips: { color: "#d6204f", finish: "satin", amount: 0.9 }, blush: { color: "#ff6d8a", placement: "apple", amount: 0.8 }, shadow: { colors: ["#c46aa0"], style: "smoky", amount: 0.8, shimmer: 0 }, liner: { color: "#14101a", style: "wing", amount: 1 }, lashes: { style: "doll", amount: 1 }, brows: { fill: 0.6, lift: 0 } }));
  const ey = (e: unknown) => ({ ...wbase, eyes: e, closed: [false] });
  for (const st of ["tint", "solid", "ring", "galaxy", "heart", "star", "slit", "glow"]) runS(`eyes-${st}`, "glameyes", ey({ iris: { color: "#2fb5ff", color2: "#a0f0ff", style: st, amount: 1 }, sparkle: 0.7, brighten: 0.3 }));
  runS("eyes-only-iris", "glameyes", ey({ iris: { color: "#2fb5ff", style: "solid", amount: 1 }, sparkle: 0, brighten: 0 }));
  runS("eyes-only-spark", "glameyes", ey({ sparkle: 0.7, brighten: 0 }));
  runS("eyes-only-bright", "glameyes", ey({ sparkle: 0, brighten: 0.4 }));
  runS("eyes-closed", "glameyes", { ...wbase, eyes: { iris: { color: "#2fb5ff", style: "solid", amount: 1 }, sparkle: 1, brighten: 0 }, closed: [true] });
  for (const fin of ["matte", "shimmer", "glitter", "neon"]) runS(`paint-${fin}`, "glampaint", { ...wbase, paint: [{ design: "freckles", colors: ["#c44a2a"], finish: fin, opacity: 1, seed: 3 }] });
  return out;
};

// ---- parity: the GLSL twins against glam/math ----

interface ParityCase {
  name: string;
  /** GLSL statements computing `vec4 r` from a, b, c (three vec4 per sample). */
  body: string;
  /** Inputs in [0, 1] → expected r. */
  cpu: (a: number[], b: number[], c: number[]) => number[];
  tol: number;
}

const lab = (x: number[]): Vec3 => [0.05 + 0.9 * (x[0] as number), -0.15 + 0.3 * (x[1] as number), -0.15 + 0.3 * (x[2] as number)];
const rgb = (x: number[]): Vec3 => [x[0] as number, x[1] as number, x[2] as number];

const CASES: ParityCase[] = [
  {
    name: "skinPixel",
    body: "vec3 t = vec3(1.0, 0.9, 0.8); r = vec4(glamSkinPixel(a.rgb, b.rgb, a.w, b.w, c.x, vec3(0.7 + 0.1 * c.y, 0.04 * c.z, 0.05 * c.w), vec4(0.8, 0.7, 0.6, 0.4), vec2(0.5, 0.6), hex(t)), 0.0);",
    cpu: (a, b, c) => [...skinPixel({ src: rgb(a), smoothed: rgb(b), mask: a[3] as number, zoneHigh: b[3] as number, zoneContour: c[0] as number }, [0.7 + 0.1 * (c[1] as number), 0.04 * (c[2] as number), 0.05 * (c[3] as number)], { smooth: 0.8, even: 0.7, glow: 0.6, keepTexture: 0.4, contour: 0.5, highlight: 0.6 }, [1, 0.9, 0.8]), 0],
    tol: 1e-4,
  },
  { name: "hairLab", body: "r = vec4(glamHairLab(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), vec3(0.05 + 0.9 * b.x, -0.15 + 0.3 * b.y, -0.15 + 0.3 * b.z)), 0.0);", cpu: (a, b) => [...hairLab(lab(a), lab(b)), 0], tol: 1e-4 },
  { name: "hairShine", body: "r = vec4(glamHairShine(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), 0.8, b.x), 0.0);", cpu: (a, b) => [...hairShine(lab(a), 0.8, b[0] as number), 0], tol: 1e-4 },
  { name: "lipLab", body: "r = vec4(glamLipLab(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), vec3(0.05 + 0.9 * b.x, -0.15 + 0.3 * b.y, -0.15 + 0.3 * b.z), 0.55, 0.8), 0.0);", cpu: (a, b) => [...lipLab(lab(a), lab(b), "satin", 0.8), 0], tol: 1e-4 },
  { name: "lipSpec", body: "r = vec4(glamLipSpec(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), 0.22, 0.3, b.x), 0.0);", cpu: (a, b) => [...lipSpec(lab(a), "gloss", b[0] as number), 0], tol: 1e-4 },
  { name: "blushLab", body: "r = vec4(glamBlushLab(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), vec3(0.05 + 0.9 * b.x, -0.15 + 0.3 * b.y, -0.15 + 0.3 * b.z), b.w), 0.0);", cpu: (a, b) => [...blushLab(lab(a), lab(b), b[3] as number), 0], tol: 1e-4 },
  { name: "irisTint", body: "r = vec4(glamIrisTint(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), vec3(0.05 + 0.9 * b.x, -0.15 + 0.3 * b.y, -0.15 + 0.3 * b.z), 0.9), 0.0);", cpu: (a, b) => [...irisTint(lab(a), lab(b), 0.9), 0], tol: 1e-4 },
  { name: "irisSolid", body: "r = vec4(glamIrisSolid(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), vec3(0.05 + 0.9 * b.x, -0.15 + 0.3 * b.y, -0.15 + 0.3 * b.z), 0.9), 0.0);", cpu: (a, b) => [...irisSolid(lab(a), lab(b), 0.9), 0], tol: 1e-4 },
  { name: "whitesLab", body: "r = vec4(glamWhitesLab(vec3(0.05 + 0.9 * a.x, -0.15 + 0.3 * a.y, -0.15 + 0.3 * a.z), 0.3, b.x), 0.0);", cpu: (a, b) => [...whitesLab(lab(a), 0.3, b[0] as number), 0], tol: 1e-4 },
  { name: "paintMatte", body: "r = vec4(glamPaintMatte(a.rgb, b.rgb, b.w, 0.8), 0.0);", cpu: (a, b) => [...paintMatte(rgb(a), rgb(b), b[3] as number, 0.8), 0], tol: 1e-4 },
  { name: "oklab", body: "r = vec4(fromOk(toOk(a.rgb)), 0.0);", cpu: (a) => [...oklabToLinear(linearToOklab(rgb(a))), 0], tol: 1e-4 },
  { name: "shadow wash/smoky/cut/halo", body: "r = vec4(glamShadowWeight(0, a.x * 1.4, a.y), glamShadowWeight(1, a.x * 1.4, a.y), glamShadowWeight(2, a.x * 1.4, a.y), glamShadowWeight(3, a.x * 1.4, a.y));", cpu: (a) => (["wash", "smoky", "cut-crease", "halo"] as const).map((st) => shadowWeight(st, (a[0] as number) * 1.4, a[1] as number)), tol: 1e-4 },
  { name: "shadow graphic", body: "r = vec4(glamShadowWeight(4, a.x * 1.4, a.y), 0.0, 0.0, 0.0);", cpu: (a) => [shadowWeight("graphic", (a[0] as number) * 1.4, a[1] as number), 0, 0, 0], tol: 1e-4 },
];

window.__parity = async () => {
  const N = 512;
  const canvas = document.createElement("canvas");
  canvas.width = N;
  canvas.height = 1;
  const gl = createContext(canvas, { alpha: true });
  const fs = new Fullscreen(gl);
  // deterministic inputs in [0, 1]
  let seed = 12345;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const input = new Float32Array(N * 3 * 4);
  for (let i = 0; i < input.length; i++) input[i] = rnd();
  const inTex = gl.createTexture() as WebGLTexture;
  gl.bindTexture(gl.TEXTURE_2D, inTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, N, 3, 0, gl.RGBA, gl.FLOAT, input);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const outTex = gl.createTexture() as WebGLTexture;
  gl.bindTexture(gl.TEXTURE_2D, outTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, N, 1, 0, gl.RGBA, gl.FLOAT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const fb = gl.createFramebuffer() as WebGLFramebuffer;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTex, 0);
  const res: Record<string, { maxDiff: number; tol: number }> = {};
  for (const cs of CASES) {
    const src = `${PASS_HEAD}precision highp sampler2D;\n${G.GLSL_OKLAB}${G.GLSL_SKIN_MATH}${G.GLSL_HAIR_MATH}${G.GLSL_MAKEUP_MATH}${G.GLSL_EYES_MATH}${G.GLSL_PAINT_MATH}
vec3 hex(vec3 t) { return t; }
void main() {
  int i = int(gl_FragCoord.x);
  vec4 a = texelFetch(u_src, ivec2(i, 0), 0); vec4 b = texelFetch(u_src, ivec2(i, 1), 0); vec4 c = texelFetch(u_src, ivec2(i, 2), 0);
  vec4 r = vec4(0.0);
  ${cs.body}
  o = r;
}`;
    const prog = new Program(gl, FULLSCREEN_VS, src);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, N, 1);
    prog.use().tex("u_src", 0, inTex).f2("u_res", N, 1);
    fs.draw();
    const px = new Float32Array(N * 4);
    gl.readPixels(0, 0, N, 1, gl.RGBA, gl.FLOAT, px);
    let max = 0;
    for (let i = 0; i < N; i++) {
      const a = Array.from(input.subarray(i * 4, i * 4 + 4)), b = Array.from(input.subarray((N + i) * 4, (N + i) * 4 + 4)), c = Array.from(input.subarray((2 * N + i) * 4, (2 * N + i) * 4 + 4));
      const want = cs.cpu(a, b, c);
      for (let k = 0; k < 4; k++) max = Math.max(max, Math.abs((px[i * 4 + k] as number) - (want[k] as number)));
    }
    res[cs.name] = { maxDiff: max, tol: cs.tol };
    prog.dispose();
  }
  return res;
};
