/** Seeded numbers and noise. Pure: no Math.random, no clock. */

/** 0..1 from two integers and a seed. */
export function hash(a: number, b = 0, seed = 0): number {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A stream of 0..1 values (mulberry32). */
export function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from a string (ids). */
export function seedOf(text: string, seed = 0): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Value noise 0..1 along a line. */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x);
  const t = smooth(x - i);
  return hash(i, 7, seed) * (1 - t) + hash(i + 1, 7, seed) * t;
}

/** Value noise 0..1 on a plane. */
export function noise2(x: number, y: number, seed = 0): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(x - i);
  const v = smooth(y - j);
  const a = hash(i, j, seed);
  const b = hash(i + 1, j, seed);
  const c = hash(i, j + 1, seed);
  const d = hash(i + 1, j + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Summed octaves of noise1, 0..1. */
export function fbm1(x: number, seed = 0, octaves = 4): number {
  let v = 0;
  let a = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    v += a * noise1(x * (1 << o), seed + o * 31);
    norm += a;
    a *= 0.5;
  }
  return v / norm;
}

export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number): number => smooth(clamp((x - a) / (b - a || 1e-9)));

/** Linear sample of an array at a fractional index, held at the ends. */
export function sample(a: ArrayLike<number>, i: number): number {
  const n = a.length;
  if (!n) return 0;
  if (i <= 0) return a[0] as number;
  if (i >= n - 1) return a[n - 1] as number;
  const k = Math.floor(i);
  return (a[k] as number) * (1 - (i - k)) + (a[k + 1] as number) * (i - k);
}

/** Mean of `a` over [from, to] (fractional indexes), for zoomed-out views. */
export function meanOver(a: ArrayLike<number>, from: number, to: number): number {
  if (to - from <= 1) return sample(a, (from + to) / 2);
  let s = 0;
  const n = Math.min(24, Math.ceil(to - from));
  for (let k = 0; k < n; k++) s += sample(a, from + ((k + 0.5) / n) * (to - from));
  return s / n;
}

export function hexRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export const rgba = (c: readonly [number, number, number], a: number): string =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
