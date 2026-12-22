/**
 * The outline. Time goes once round, clockwise from twelve; the radius is the
 * loudness, so a kick is a comet, a pad is a round stone, hats are a burr and a
 * voice is a string of petals. Low sounds sit squat and near the ground, high
 * ones stand tall and float. The seed gives each file its own unevenness.
 */
import type { BodyData, Traits } from "./model";

export interface Shape {
  /** Outline points in a box of side 1. */
  xs: Float32Array;
  ys: Float32Array;
  /** Radius of each point from the centre, same units. */
  rs: Float32Array;
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  /** Extent of the outline. */
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** A small seeded generator (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise round a circle, -1..1, with `knots` bumps. */
export function ringNoise(seed: number, knots: number): (turn: number) => number {
  const r = random(seed);
  const v = Array.from({ length: knots }, () => r() * 2 - 1);
  return (turn) => {
    const x = (((turn % 1) + 1) % 1) * knots;
    const i = Math.floor(x);
    const f = x - i;
    const s = f * f * (3 - 2 * f);
    return (v[i % knots] ?? 0) * (1 - s) + (v[(i + 1) % knots] ?? 0) * s;
  };
}

/** The value of an evenly spread array at turn 0..1. */
export function sample(a: number[] | null, turn: number): number {
  if (!a?.length) return 0;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(turn * a.length)))] ?? 0;
}

/** `a` in n buckets; a bucket keeps most of its loudest value so hits survive small sizes. */
export function resample(a: number[], n: number): Float32Array {
  const out = new Float32Array(n);
  if (!a.length) return out;
  for (let i = 0; i < n; i++) {
    const from = (i * a.length) / n;
    const to = ((i + 1) * a.length) / n;
    if (to - from <= 1) {
      const x = Math.max(0, Math.min(a.length - 1, from));
      const k = Math.floor(x);
      out[i] = (a[k] ?? 0) + ((a[Math.min(a.length - 1, k + 1)] ?? 0) - (a[k] ?? 0)) * (x - k);
      continue;
    }
    let peak = 0;
    let sum = 0;
    let count = 0;
    for (let k = Math.floor(from); k < Math.ceil(to) && k < a.length; k++) {
      const v = a[k] ?? 0;
      peak = Math.max(peak, v);
      sum += v;
      count++;
    }
    out[i] = 0.65 * peak + 0.35 * (sum / Math.max(1, count));
  }
  return out;
}

export function shapeOf(body: BodyData, t: Traits, points: number): Shape {
  const n = Math.max(48, Math.min(720, Math.round(points)));
  const env = resample(body.envelope ?? [], n);
  const wob = ringNoise(body.seed, 7);
  const fine = ringNoise(body.seed ^ 0x9e3779b9, 23);
  const rough = random(body.seed ^ 0x1234);
  const small = n < 100;
  const core = small ? 0.36 : 0.27;
  const rs = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const turn = i / n;
    const prev = env[(i + n - 1) % n] ?? 0;
    const next = env[(i + 1) % n] ?? 0;
    // the seam between end and start stays sharp: it is the attack
    const v = i === 0 || i === n - 1 ? (env[i] ?? 0) : 0.2 * prev + 0.6 * (env[i] ?? 0) + 0.2 * next;
    const loud = Math.pow(v, 1.7);
    const grain = sample(body.noise, turn);
    const jag = (rough() - 0.5) * grain * (small ? 0.06 : 0.11) * (0.4 + loud);
    rs[i] = (core + (1 - core) * loud) * (1 + 0.04 * wob(turn) + 0.018 * fine(turn)) + jag;
  }
  const height = t.pitch >= 0 ? t.pitch : t.brightness;
  const squat = 0.5 - Math.min(1, Math.max(0, height));
  const sx = 1 + 0.26 * squat;
  const sy = 1 / sx;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.sin(a) * (rs[i] ?? 0) * sx;
    const y = -Math.cos(a) * (rs[i] ?? 0) * sy;
    xs[i] = x;
    ys[i] = y;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // Fill the box, but let a one-sided shape grow only so far.
  const scale = Math.min(0.76 / Math.max(right - left, bottom - top, 1e-6), 0.54);
  const halfH = ((bottom - top) * scale) / 2;
  const want = 0.5 + 0.34 * squat * 0.8;
  const mid = Math.min(0.9 - halfH, Math.max(0.08 + halfH, want));
  const cx = 0.5 - ((left + right) / 2) * scale;
  const cy = mid - ((top + bottom) / 2) * scale;
  for (let i = 0; i < n; i++) {
    xs[i] = cx + (xs[i] ?? 0) * scale;
    ys[i] = cy + (ys[i] ?? 0) * scale;
    rs[i] = (rs[i] ?? 0) * scale;
  }
  return { xs, ys, rs, cx, cy, sx, sy, top: cy + top * scale, bottom: cy + bottom * scale, left: cx + left * scale, right: cx + right * scale };
}
