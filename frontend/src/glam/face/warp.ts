/**
 * Local warps (SPEC §5.3).
 *
 * A shape layer becomes ≤ 24 warps per face. Everything is in isotropic photo units: x in 0..aspect, y in 0..1
 * (y down), so a circle is a circle. A warp is one smooth bump of displacement (the forward map moves the content
 * at p to p + D(p)):
 *   radial:  D(p) = (p − c) · s · f(q)            s > 0 grows the content around c, s < 0 shrinks it
 *   pull:    D(p) = d · s · r · f(q)              moves the content along d by up to s·r
 *   with q = |p − c|² / r² and f(q) = (1 − q)³ for q < 1 (0 beyond), so the bump is C² and has finite support.
 * Wobble ("jelly", only in Make it move): s(t) = s + wob · K · (sin(ph + ω·t) − sin(ph)), which is exactly s at
 * t = 0 and adds motion even when s = 0.
 *
 * Rules (tested):
 *  - No fold-over: the summed displacement's Jacobian has operator norm < 0.6 on a sample grid at amount 1 (so
 *    < 0.9 at the largest amount 1.5), wobble swing included, so the map stays one-to-one.
 *  - Background stays put: every warp's disc lies inside the face box grown to 1.6 ×.
 *  - Identity: an empty shape layer, or one with only zeros, gives no warps; at t = 0 wobble adds nothing.
 *
 * glamshape solves the inverse map per pixel (3 fixed-point iterations s ← x − D(s)); the other passes get
 * `forwardPoints` (where the landmarks land). Sign convention of the shape fields: positive = more of the named
 * thing (eyes bigger, nose bigger, lips fuller, head bigger, forehead taller, chin longer, jaw wider, cheeks
 * fuller, smile corners up, brows up) except faceSlim (positive = slimmer).
 */
import type { Face, ShapeLayer, Warp } from "../types";
import { LM } from "./regions";

export const MAX_WARPS_PER_FACE = 24;
/** Wobble angular speed per second of motion time (≈ 0.86 Hz). */
export const WOBBLE_RAD_PER_SEC = 5.4;
/** Amplitude of the wobble swing in strength units (radial scale, pull in units of r). */
export const WOBBLE_K_RADIAL = 0.1;
export const WOBBLE_K_PULL = 0.05;
/** The displacement gradient bound at amount 1. */
export const MAX_GRADIENT = 0.6;
/** Warps stay inside the face box grown by this factor. */
export const BOX_GROW = 1.6;
/**
 * A radial warp scales everything inside RADIAL_FLAT of its radius evenly (1 + s), then eases back to nothing at the
 * rim. A flat top makes a whole eye, nose or head bigger instead of only its middle (the shader uses the same curve).
 */
export const RADIAL_FLAT = 0.4;

/** The radial falloff g(t) = 1 − smoothstep(RADIAL_FLAT, 1, t) for t = distance / radius. */
export function radialFalloff(t: number): number {
  const u = Math.max(0, Math.min(1, (t - RADIAL_FLAT) / (1 - RADIAL_FLAT)));
  return 1 - u * u * (3 - 2 * u);
}

/** dg/dt of radialFalloff. */
function radialFalloffSlope(t: number): number {
  const u = (t - RADIAL_FLAT) / (1 - RADIAL_FLAT);
  if (u <= 0 || u >= 1) return 0;
  return (-6 * u * (1 - u)) / (1 - RADIAL_FLAT);
}

type V2 = [number, number];

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
const len = (a: V2): number => Math.hypot(a[0], a[1]);
const norm = (a: V2): V2 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
const mid = (a: V2, b: V2): V2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function wobK(kind: Warp["kind"]): number {
  return kind === "radial" ? WOBBLE_K_RADIAL : WOBBLE_K_PULL;
}

/** Effective strength of a warp at motion time `tSec` (at 0 it is exactly w.s). */
export function warpStrength(w: Warp, tSec: number): number {
  if (!w.wob) return w.s;
  return w.s + w.wob * wobK(w.kind) * (Math.sin(w.ph + WOBBLE_RAD_PER_SEC * tSec) - Math.sin(w.ph));
}

/** The displacement of one warp at an isotropic point. */
export function warpDisplacement(w: Warp, x: number, y: number, tSec = 0): V2 {
  const vx = x - w.c[0], vy = y - w.c[1];
  const q = (vx * vx + vy * vy) / (w.r * w.r);
  if (q >= 1) return [0, 0];
  const s = warpStrength(w, tSec);
  if (w.kind === "radial") {
    const g = radialFalloff(Math.sqrt(q));
    return [vx * s * g, vy * s * g];
  }
  const a = 1 - q;
  const f = a * a * a;
  return [w.d[0] * s * w.r * f, w.d[1] * s * w.r * f];
}

/** The 2 × 2 Jacobian of one warp for strength `s` at a point: [a, b, c, d] = [[dDx/dx, dDx/dy], [dDy/dx, dDy/dy]]. */
function warpJacobian(kind: Warp["kind"], c: V2, r: number, d: V2, s: number, x: number, y: number): [number, number, number, number] {
  const vx = x - c[0], vy = y - c[1];
  const q = (vx * vx + vy * vy) / (r * r);
  if (q >= 1) return [0, 0, 0, 0];
  const a = 1 - q;
  if (kind === "radial") {
    // D = s·g(t)·v with t = |v|/r: J = s·g·I + s·g'(t)/(r·t)·v vᵀ.
    const t = Math.sqrt(q);
    const g = s * radialFalloff(t);
    const k = t > 1e-9 ? (s * radialFalloffSlope(t)) / (r * r * t) : 0;
    return [g + k * vx * vx, k * vx * vy, k * vx * vy, g + k * vy * vy];
  }
  const k = (-6 * s * a * a) / r;
  return [k * d[0] * vx, k * d[0] * vy, k * d[1] * vx, k * d[1] * vy];
}

/** Operator (spectral) norm of a 2 × 2 matrix. */
function opNorm(j: readonly [number, number, number, number]): number {
  const [a, b, c, d] = j;
  const p = a * a + b * b + c * c + d * d;
  const det = a * d - b * c;
  const disc = Math.max(0, p * p - 4 * det * det);
  return Math.sqrt((p + Math.sqrt(disc)) / 2);
}

interface Frame {
  P: (i: number) => V2;
  W: number;
  H: number;
  c: V2;
  up: V2;
  right: V2;
  box: [number, number, number, number];
}

function frameOf(face: Face, aspect: number): Frame {
  const pts = face.pts;
  const P = (i: number): V2 => [(pts[i * 3] as number) * aspect, pts[i * 3 + 1] as number];
  const W = len(sub(P(LM.faceLeft), P(LM.faceRight))) || 1e-3;
  const H = len(sub(P(LM.forehead), P(LM.chin))) || 1e-3;
  const up = norm(sub(P(LM.forehead), P(LM.chin)));
  const right: V2 = [-up[1], up[0]];
  const c = mid(mid(P(LM.forehead), P(LM.chin)), mid(P(LM.faceRight), P(LM.faceLeft)));
  const [bx, by, bw, bh] = face.box;
  return { P, W, H, c, up, right, box: [bx * aspect, by, bw * aspect, bh] };
}

/** The distance from `c` to the edge of the face box grown by BOX_GROW (0 if outside). */
function roomAround(box: [number, number, number, number], c: V2): number {
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  const hx = (box[2] * BOX_GROW) / 2, hy = (box[3] * BOX_GROW) / 2;
  return Math.max(0, Math.min(cx + hx - c[0], c[0] - (cx - hx), cy + hy - c[1], c[1] - (cy - hy)));
}

/** The ≤ 24 warps of one face for a shape layer (strengths already clamped: no folding). `aspect` = w / h. */
export function buildWarps(face: Face, shape: ShapeLayer, aspect: number, browLift: number): Warp[] {
  const fr = frameOf(face, aspect);
  const { P, W, H, up, right } = fr;
  const out: Warp[] = [];
  const wobble = Math.max(0, Math.min(1, shape.wobble ?? 0));
  const v = (k: number | undefined): number => Math.max(-1, Math.min(1, k ?? 0));
  const phase = (i: number): number => ((i * 2.399963 + (face.box[0] + face.box[1]) * 7) % (Math.PI * 2));

  const radial = (c: V2, r: number, s: number): void => {
    out.push({ kind: "radial", c, r, d: [0, 0], s: Math.max(-0.5, Math.min(0.5, s)), ph: phase(out.length), wob: wobble });
  };
  const pull = (c: V2, r: number, d: V2, s: number): void => {
    out.push({ kind: "pull", c, r, d: norm(d), s: Math.max(-0.3, Math.min(0.3, s)), ph: phase(out.length), wob: wobble });
  };
  const eyeCentre = (ids: number[]): V2 => {
    let x = 0, y = 0;
    for (const i of ids) {
      const p = P(i);
      x += p[0];
      y += p[1];
    }
    return [x / ids.length, y / ids.length];
  };
  const eyeR = eyeCentre([33, 133, 159, 145]);
  const eyeL = eyeCentre([263, 362, 386, 374]);
  const eyeW = len(sub(P(133), P(33)));
  const mouthC = mid(P(61), P(291));
  const mouthW = len(sub(P(291), P(61)));
  const noseC = mid(P(4), P(168));
  // The image-left side is the person's right; "outward" from the midline there is −right.
  const outL: V2 = mul(right, -1);
  const outR: V2 = right;

  if (v(shape.eyes)) {
    for (const c of [eyeR, eyeL]) radial(c, 1.15 * eyeW, 0.5 * v(shape.eyes));
  }
  if (v(shape.faceSlim)) {
    // Pull both lower cheeks / jaw sides towards the midline.
    pull(mid(P(93), P(172)), 0.55 * W, right, 0.32 * v(shape.faceSlim));
    pull(mid(P(323), P(397)), 0.55 * W, mul(right, -1), 0.32 * v(shape.faceSlim));
  }
  if (v(shape.jaw)) {
    pull(P(LM.jawRight), 0.42 * W, outL, 0.2 * v(shape.jaw));
    pull(P(LM.jawLeft), 0.42 * W, outR, 0.2 * v(shape.jaw));
  }
  if (v(shape.chin)) {
    pull(P(LM.chin), 0.34 * W, mul(up, -1), 0.3 * v(shape.chin));
  }
  if (v(shape.nose)) {
    radial(noseC, 0.42 * W, 0.35 * v(shape.nose));
  }
  if (v(shape.lips)) {
    radial(mouthC, 0.95 * mouthW, 0.35 * v(shape.lips));
  }
  if (v(shape.smile)) {
    pull(P(61), 0.3 * W, add(up, mul(outL, 0.35)), 0.26 * v(shape.smile));
    pull(P(291), 0.3 * W, add(up, mul(outR, 0.35)), 0.26 * v(shape.smile));
  }
  if (v(shape.forehead)) {
    pull(mid(P(LM.forehead), P(9)), 0.5 * W, up, 0.28 * v(shape.forehead));
  }
  if (v(shape.head)) {
    radial(fr.c, 0.95 * Math.max(W, H * 0.8), 0.45 * v(shape.head));
  }
  if (v(shape.cheeks)) {
    radial(P(LM.appleRight), 0.32 * W, 0.3 * v(shape.cheeks));
    radial(P(LM.appleLeft), 0.32 * W, 0.3 * v(shape.cheeks));
  }
  const lift = Math.max(-1, Math.min(1, browLift));
  if (lift) {
    pull(P(LM.browRight), 0.3 * W, up, 0.2 * lift);
    pull(P(LM.browLeft), 0.3 * W, up, 0.2 * lift);
  }
  if (wobble > 0) {
    // Jelly bodies that move on their own (s = 0, so the photo at t = 0 is untouched).
    const jelly: Array<[V2, number]> = [
      [P(LM.appleRight), 0.34 * W],
      [P(LM.appleLeft), 0.34 * W],
      [mouthC, 0.4 * W],
      [P(LM.chin), 0.34 * W],
      [mid(P(LM.forehead), P(9)), 0.4 * W],
      [noseC, 0.3 * W],
    ];
    for (const [c, r] of jelly) {
      if (out.length >= MAX_WARPS_PER_FACE) break;
      radial(c, r, 0);
    }
  }
  if (out.length === 0) return out;

  // Nothing moves beyond the face box grown 1.6 ×: each disc must fit.
  for (const w of out) w.r = Math.max(1e-4, Math.min(w.r, roomAround(fr.box, w.c)));
  return limitGradient(out, fr.box);
}

/** Scales every strength (and wobble depth) so that the displacement gradient stays below MAX_GRADIENT on a grid. */
function limitGradient(warps: Warp[], box: [number, number, number, number]): Warp[] {
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  const hx = (box[2] * BOX_GROW) / 2, hy = (box[3] * BOX_GROW) / 2;
  const N = 64;
  let worst = 0;
  for (let gy = 0; gy <= N; gy++) {
    for (let gx = 0; gx <= N; gx++) {
      const x = cx - hx + (2 * hx * gx) / N, y = cy - hy + (2 * hy * gy) / N;
      let a = 0, b = 0, c = 0, d = 0;
      let swing = 0;
      for (const w of warps) {
        const j = warpJacobian(w.kind, w.c, w.r, w.d, w.s, x, y);
        a += j[0];
        b += j[1];
        c += j[2];
        d += j[3];
        if (w.wob) swing += opNorm(warpJacobian(w.kind, w.c, w.r, w.d, 2 * wobK(w.kind) * w.wob, x, y));
      }
      worst = Math.max(worst, opNorm([a, b, c, d]) + swing);
    }
  }
  if (worst > MAX_GRADIENT) {
    const k = (MAX_GRADIENT / worst) * 0.95;
    for (const w of warps) {
      w.s *= k;
      w.wob *= k;
    }
  }
  // The norm bound alone lets two compressions meet (both eigenvalues near −0.9 at the top Amount): keep the area
  // ratio at the top Amount above MIN_AREA too.
  for (let tries = 0; tries < 12 && minArea(warps, box, TOP_AMOUNT) < MIN_AREA; tries++) {
    for (const w of warps) {
      w.s *= 0.9;
      w.wob *= 0.9;
    }
  }
  return warps;
}

/** The highest Amount a look can be applied at (glam/amount.ts MAX_AMOUNT). */
const TOP_AMOUNT = 1.5;
/** The smallest area ratio (Jacobian determinant) a warp field may reach at the top Amount. */
const MIN_AREA = 0.1;

/** The smallest determinant of I + amount·J over the grown face box. */
function minArea(warps: readonly Warp[], box: [number, number, number, number], amount: number): number {
  const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  const hx = (box[2] * BOX_GROW) / 2, hy = (box[3] * BOX_GROW) / 2;
  const N = 48;
  let lo = Infinity;
  for (let gy = 0; gy <= N; gy++) {
    for (let gx = 0; gx <= N; gx++) {
      const x = cx - hx + (2 * hx * gx) / N, y = cy - hy + (2 * hy * gy) / N;
      let a = 1, b = 0, c = 0, d = 1;
      for (const w of warps) {
        const j = warpJacobian(w.kind, w.c, w.r, w.d, w.s * amount, x, y);
        a += j[0];
        b += j[1];
        c += j[2];
        d += j[3];
      }
      lo = Math.min(lo, a * d - b * c);
    }
  }
  return lo;
}

/**
 * Where points (x, y pairs in 0..1, y down; length 2n) end up after the warps at time `tMs` (wobble; 0 = the still).
 * Returns a new array. `aspect` = w / h.
 */
export function forwardPoints(pts: ArrayLike<number>, warps: readonly Warp[], aspect: number, tMs = 0): Float32Array {
  const out = new Float32Array(pts.length);
  const t = tMs / 1000;
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = (pts[i] as number) * aspect, y = pts[i + 1] as number;
    let dx = 0, dy = 0;
    for (const w of warps) {
      const d = warpDisplacement(w, x, y, t);
      dx += d[0];
      dy += d[1];
    }
    out[i] = (x + dx) / aspect;
    out[i + 1] = y + dy;
  }
  return out;
}

/**
 * The inverse map the shader solves (3 fixed-point iterations: s ← x − D(s)), on the CPU: the source point that
 * lands at the isotropic point (x, y). Used by tests and the reference.
 */
export function inversePoint(x: number, y: number, warps: readonly Warp[], iterations = 3, tSec = 0): V2 {
  let sx = x, sy = y;
  for (let it = 0; it < iterations; it++) {
    let dx = 0, dy = 0;
    for (const w of warps) {
      const d = warpDisplacement(w, sx, sy, tSec);
      dx += d[0];
      dy += d[1];
    }
    sx = x - dx;
    sy = y - dy;
  }
  return [sx, sy];
}

/** The summed Jacobian's operator norm and determinant at an isotropic point (tests). */
export function fieldJacobian(warps: readonly Warp[], x: number, y: number): { norm: number; det: number } {
  let a = 1, b = 0, c = 0, d = 1;
  let na = 0, nb = 0, nc = 0, nd = 0;
  for (const w of warps) {
    const j = warpJacobian(w.kind, w.c, w.r, w.d, w.s, x, y);
    na += j[0];
    nb += j[1];
    nc += j[2];
    nd += j[3];
  }
  a += na;
  b += nb;
  c += nc;
  d += nd;
  return { norm: opNorm([na, nb, nc, nd]), det: a * d - b * c };
}
