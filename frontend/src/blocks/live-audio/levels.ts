/** Levels and 60-points-a-second histories of a lane, side or the master. */
import { OnePole } from "../dsp/lib/filters";
import type { Levels } from "./types";

export const HISTORY_RATE = 60;
export const HISTORY_POINTS = 20 * HISTORY_RATE;
/** rms, peak, low, mid, high */
export const LEVEL_FIELDS = 5;

export class Meter {
  private lo = new OnePole();
  private hi = new OnePole();
  private sum = 0;
  private peak = 0;
  private l = 0;
  private m = 0;
  private h = 0;
  private n = 0;

  constructor(sampleRate: number) {
    this.lo.set(sampleRate, 200);
    this.hi.set(sampleRate, 2500);
  }

  add(L: Float32Array, R: Float32Array, n: number): void {
    let { sum, peak, l, m, h } = this;
    for (let i = 0; i < n; i++) {
      const a = L[i]!;
      const b = R[i]!;
      const x = 0.5 * (a + b);
      const low = this.lo.tick(x);
      const under = this.hi.tick(x);
      sum += 0.5 * (a * a + b * b);
      const p = Math.max(a < 0 ? -a : a, b < 0 ? -b : b);
      if (p > peak) peak = p;
      l += low * low;
      m += (under - low) * (under - low);
      h += (x - under) * (x - under);
    }
    this.sum = sum;
    this.peak = peak;
    this.l = l;
    this.m = m;
    this.h = h;
    this.n += n;
  }

  /** Writes the window's levels and starts the next one. */
  take(out: Float32Array, at: number): void {
    const n = this.n || 1;
    out[at] = Math.sqrt(this.sum / n);
    out[at + 1] = this.peak;
    out[at + 2] = Math.sqrt(this.l / n);
    out[at + 3] = Math.sqrt(this.m / n);
    out[at + 4] = Math.sqrt(this.h / n);
    this.sum = this.peak = this.l = this.m = this.h = 0;
    this.n = 0;
  }
}

export function levelsFrom(data: Float32Array, at: number): Levels {
  return { rms: data[at] ?? 0, peak: data[at + 1] ?? 0, low: data[at + 2] ?? 0, mid: data[at + 3] ?? 0, high: data[at + 4] ?? 0 };
}

export class History {
  private ring = new Float32Array(HISTORY_POINTS);
  private w = 0;
  push(v: number): void {
    this.ring[this.w] = v;
    this.w = (this.w + 1) % HISTORY_POINTS;
  }
  /** The last `seconds`, newest last (zeros before the start). */
  last(seconds: number): Float32Array {
    const n = Math.max(0, Math.min(HISTORY_POINTS, Math.round(seconds * HISTORY_RATE)));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.ring[(this.w - n + i + HISTORY_POINTS) % HISTORY_POINTS]!;
    return out;
  }
}
