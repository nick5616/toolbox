/**
 * Small deterministic maths for devices and the mixer. No Math.random, Date or
 * performance.now anywhere in blocks/dsp.
 */

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => (g > 1e-12 ? 20 * Math.log10(g) : -240);

/** Feedback states below this are zeroed: V8 does not flush denormals and they are slow. */
export const flush = (v: number): number => (v < 1e-18 && v > -1e-18 ? 0 : v);

/** One-pole coefficient for a time constant: y += (x - y) * coef. */
export const smoothCoef = (seconds: number, rate: number): number => (seconds <= 0 ? 1 : 1 - Math.exp(-1 / (seconds * rate)));

/** Seeded RNG (mulberry32), 0 <= v < 1. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic Hann window (sums to a constant at hop = n/4 when squared). */
export function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** Transparent below `knee`, then bends smoothly towards ±1. */
export function softClip(x: number, knee = 0.7): number {
  const a = x < 0 ? -x : x;
  if (a <= knee) return x;
  const r = 1 - knee;
  const y = knee + r * Math.tanh((a - knee) / r);
  return x < 0 ? -y : y;
}

/** MIDI note to Hz. */
export const midiHz = (note: number): number => 440 * Math.pow(2, (note - 69) / 12);

/**
 * A value that moves in a straight line to its target: call `to`, then `next`
 * once per sample (or `skip(n)` per block). Devices use it so block-rate
 * parameters don't zipper.
 */
export class Ramp {
  value: number;
  private target: number;
  private step = 0;
  private left = 0;
  constructor(value = 0) {
    this.value = value;
    this.target = value;
  }
  get end(): number {
    return this.target;
  }
  to(target: number, frames: number): void {
    if (target === this.target) return;
    this.target = target;
    if (frames < 1) {
      this.value = target;
      this.left = 0;
      return;
    }
    this.left = Math.round(frames);
    this.step = (target - this.value) / this.left;
  }
  jump(v: number): void {
    this.value = this.target = v;
    this.left = 0;
  }
  next(): number {
    if (this.left > 0) {
      this.value += this.step;
      if (--this.left === 0) this.value = this.target;
    }
    return this.value;
  }
  skip(frames: number): number {
    if (this.left > 0) {
      if (frames >= this.left) {
        this.value = this.target;
        this.left = 0;
      } else {
        this.value += this.step * frames;
        this.left -= frames;
      }
    }
    return this.value;
  }
}
