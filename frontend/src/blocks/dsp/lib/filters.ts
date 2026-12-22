/** Biquads, state-variable and one-pole filters. One instance per channel. */
import { flush } from "./math";

export type BiquadKind = "lowpass" | "highpass" | "bandpass" | "notch" | "allpass" | "peak" | "lowshelf" | "highshelf";

/** RBJ biquad, transposed direct form II. Good for fixed or slowly set filters; sweep with `Svf`. */
export class Biquad {
  b0 = 1;
  b1 = 0;
  b2 = 0;
  a1 = 0;
  a2 = 0;
  private z1 = 0;
  private z2 = 0;

  set(kind: BiquadKind, sampleRate: number, freq: number, q = Math.SQRT1_2, gainDb = 0): this {
    const w = (2 * Math.PI * Math.min(Math.max(freq, 5), sampleRate * 0.49)) / sampleRate;
    const c = Math.cos(w);
    const s = Math.sin(w);
    const al = s / (2 * q);
    const A = Math.pow(10, gainDb / 40);
    let b0 = 1;
    let b1 = 0;
    let b2 = 0;
    let a0 = 1;
    let a1 = 0;
    let a2 = 0;
    switch (kind) {
      case "lowpass":
        b0 = (1 - c) / 2;
        b1 = 1 - c;
        b2 = b0;
        a0 = 1 + al;
        a1 = -2 * c;
        a2 = 1 - al;
        break;
      case "highpass":
        b0 = (1 + c) / 2;
        b1 = -(1 + c);
        b2 = b0;
        a0 = 1 + al;
        a1 = -2 * c;
        a2 = 1 - al;
        break;
      case "bandpass":
        b0 = al;
        b2 = -al;
        a0 = 1 + al;
        a1 = -2 * c;
        a2 = 1 - al;
        break;
      case "notch":
        b1 = -2 * c;
        b2 = 1;
        a0 = 1 + al;
        a1 = -2 * c;
        a2 = 1 - al;
        break;
      case "allpass":
        b0 = 1 - al;
        b1 = -2 * c;
        b2 = 1 + al;
        a0 = 1 + al;
        a1 = -2 * c;
        a2 = 1 - al;
        break;
      case "peak":
        b0 = 1 + al * A;
        b1 = -2 * c;
        b2 = 1 - al * A;
        a0 = 1 + al / A;
        a1 = -2 * c;
        a2 = 1 - al / A;
        break;
      case "lowshelf":
      case "highshelf": {
        const k = kind === "lowshelf" ? 1 : -1;
        const sq = 2 * Math.sqrt(A) * al;
        b0 = A * (A + 1 - k * (A - 1) * c + sq);
        b1 = 2 * k * A * (A - 1 - k * (A + 1) * c);
        b2 = A * (A + 1 - k * (A - 1) * c - sq);
        a0 = A + 1 + k * (A - 1) * c + sq;
        a1 = -2 * k * (A - 1 + k * (A + 1) * c);
        a2 = A + 1 + k * (A - 1) * c - sq;
        break;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  tick(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = flush(this.b1 * x - this.a1 * y + this.z2);
    this.z2 = flush(this.b2 * x - this.a2 * y);
    return y;
  }

  reset(): void {
    this.z1 = this.z2 = 0;
  }
}

/**
 * Trapezoidal state-variable filter (Simper). Safe to move the cutoff every
 * sample. After `tick`, read `low`, `band`, `high`; `notch` = low + high.
 */
export class Svf {
  low = 0;
  band = 0;
  high = 0;
  private ic1 = 0;
  private ic2 = 0;
  g = 0.1;
  k = Math.SQRT2;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;

  constructor() {
    this.update();
  }

  /** The prewarped frequency coefficient: interpolate this to sweep cheaply. */
  static coef(sampleRate: number, freq: number): number {
    return Math.tan((Math.PI * Math.min(Math.max(freq, 5), sampleRate * 0.47)) / sampleRate);
  }

  set(sampleRate: number, freq: number, q = Math.SQRT1_2): this {
    this.g = Svf.coef(sampleRate, freq);
    this.k = 1 / q;
    this.update();
    return this;
  }

  setGK(g: number, k: number): void {
    this.g = g;
    this.k = k;
    this.update();
  }

  private update(): void {
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }

  tick(x: number): void {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = flush(2 * v1 - this.ic1);
    this.ic2 = flush(2 * v2 - this.ic2);
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
  }

  /** A bell of `gain` (linear) at the set frequency. */
  bell(x: number, gain: number): number {
    this.tick(x);
    return x + this.k * (gain - 1) * this.band;
  }

  reset(): void {
    this.ic1 = this.ic2 = this.low = this.band = this.high = 0;
  }
}

/** One-pole lowpass; `tick(x)` returns the low part, `x - low` is the high part. */
export class OnePole {
  z = 0;
  a = 1;
  set(sampleRate: number, freq: number): this {
    this.a = 1 - Math.exp((-2 * Math.PI * Math.min(freq, sampleRate * 0.49)) / sampleRate);
    return this;
  }
  tick(x: number): number {
    this.z = flush(this.z + (x - this.z) * this.a);
    return this.z;
  }
  reset(): void {
    this.z = 0;
  }
}

/** Removes DC and sub-sonic drift (first-order highpass near `freq`). */
export class DcBlock {
  private x1 = 0;
  private y1 = 0;
  private r: number;
  constructor(sampleRate: number, freq = 12) {
    this.r = Math.exp((-2 * Math.PI * freq) / sampleRate);
  }
  tick(x: number): number {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = flush(y);
    return this.y1;
  }
  reset(): void {
    this.x1 = this.y1 = 0;
  }
}

/** Fourth-order Linkwitz-Riley split: low + high is allpass (flat). One per channel. */
export class LR4 {
  private l1 = new Biquad();
  private l2 = new Biquad();
  private h1 = new Biquad();
  private h2 = new Biquad();
  low = 0;
  high = 0;
  constructor(sampleRate: number, freq: number) {
    this.l1.set("lowpass", sampleRate, freq);
    this.l2.set("lowpass", sampleRate, freq);
    this.h1.set("highpass", sampleRate, freq);
    this.h2.set("highpass", sampleRate, freq);
  }
  tick(x: number): void {
    this.low = this.l2.tick(this.l1.tick(x));
    this.high = this.h2.tick(this.h1.tick(x));
  }
  reset(): void {
    this.l1.reset();
    this.l2.reset();
    this.h1.reset();
    this.h2.reset();
  }
}
