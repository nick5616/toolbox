/** Input level in three bands, for the pictures (also used by Black Hole). Allocation-free. */
export class Bands {
  private lo = 0;
  private hi = 0;
  private sum = 0;
  private sl = 0;
  private sm = 0;
  private sh = 0;
  private n = 0;
  private readonly aLo: number;
  private readonly aHi: number;
  constructor(sampleRate: number) {
    this.aLo = 1 - Math.exp((-2 * Math.PI * 220) / sampleRate);
    this.aHi = 1 - Math.exp((-2 * Math.PI * 2600) / sampleRate);
  }
  push(v: number): void {
    this.lo += this.aLo * (v - this.lo);
    this.hi += this.aHi * (v - this.hi);
    const m = this.hi - this.lo;
    const h = v - this.hi;
    this.sum += v * v;
    this.sl += this.lo * this.lo;
    this.sm += m * m;
    this.sh += h * h;
    this.n++;
  }
  /** Writes [rms, low, mid, high] (each roughly 0..1) at `at` and starts over. */
  read(out: Float32Array, at: number): void {
    const n = Math.max(1, this.n);
    out[at] = Math.min(1, Math.sqrt(this.sum / n) * 2.6);
    out[at + 1] = Math.min(1, Math.sqrt(this.sl / n) * 3.2);
    out[at + 2] = Math.min(1, Math.sqrt(this.sm / n) * 4);
    out[at + 3] = Math.min(1, Math.sqrt(this.sh / n) * 7);
    this.sum = this.sl = this.sm = this.sh = 0;
    this.n = 0;
  }
  reset(): void {
    this.lo = this.hi = this.sum = this.sl = this.sm = this.sh = 0;
    this.n = 0;
  }
}

/** A tiny seeded generator (mulberry32): devices never use Math.random. */
export function rng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Keeps a sample inside ±`top` without a corner: untouched to 70% of it, then
 * curving in. Devices stop at 0.7 so the mixer's fair-loudness stage (up to
 * +3 dB) can't carry them past full scale.
 */
export function softClip(v: number, top = CEILING): number {
  const a = v < 0 ? -v : v;
  const knee = top * 0.7;
  if (a <= knee) return v;
  const room = top - knee;
  const y = knee + room * Math.tanh((a - knee) / room);
  return v < 0 ? -y : y;
}
export const CEILING = 0.7;
