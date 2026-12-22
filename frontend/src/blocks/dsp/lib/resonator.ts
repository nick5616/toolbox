/**
 * A bank of ringing resonators (rotating phasors): tuned notes excited by
 * whatever goes in. Stable for any decay, and safe to retune while ringing.
 */
import { flush } from "./math";

export class ResonatorBank {
  /** Set by `tick`. */
  left = 0;
  right = 0;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly cr: Float64Array;
  private readonly ci: Float64Array;
  private readonly inGain: Float64Array;
  private readonly gl: Float64Array;
  private readonly gr: Float64Array;
  /** Resonators in use, from 0. */
  count = 0;

  constructor(
    private readonly sampleRate: number,
    readonly capacity = 48,
  ) {
    this.re = new Float64Array(capacity);
    this.im = new Float64Array(capacity);
    this.cr = new Float64Array(capacity);
    this.ci = new Float64Array(capacity);
    this.inGain = new Float64Array(capacity);
    this.gl = new Float64Array(capacity);
    this.gr = new Float64Array(capacity);
  }

  /**
   * `decay` is the RT60 in seconds; `gain` its level, about matched between
   * short and long decays for noisy input; `pan` -1..1.
   */
  set(i: number, freq: number, decay: number, gain = 1, pan = 0): void {
    if (i < 0 || i >= this.capacity) return;
    const r = Math.pow(10, -3 / (Math.max(0.005, decay) * this.sampleRate));
    const w = (2 * Math.PI * freq) / this.sampleRate;
    const audible = freq > 10 && freq < this.sampleRate * 0.47;
    this.cr[i] = r * Math.cos(w);
    this.ci[i] = r * Math.sin(w);
    this.inGain[i] = audible ? Math.sqrt(1 - r * r) : 0;
    this.gl[i] = gain * Math.min(1, 1 - pan);
    this.gr[i] = gain * Math.min(1, 1 + pan);
  }

  /** A kick straight into one resonator (a struck note). */
  strike(i: number, amount: number): void {
    if (i >= 0 && i < this.capacity) this.re[i] = this.re[i]! + amount;
  }

  /** How loud resonator `i` is ringing. */
  level(i: number): number {
    return Math.hypot(this.re[i] ?? 0, this.im[i] ?? 0);
  }

  tick(x: number): void {
    let l = 0;
    let r = 0;
    for (let i = 0; i < this.count; i++) {
      const a = this.re[i]!;
      const b = this.im[i]!;
      const re = flush(a * this.cr[i]! - b * this.ci[i]! + x * this.inGain[i]!);
      const im = flush(a * this.ci[i]! + b * this.cr[i]!);
      this.re[i] = re;
      this.im[i] = im;
      l += im * this.gl[i]!;
      r += im * this.gr[i]!;
    }
    this.left = l;
    this.right = r;
  }

  reset(): void {
    this.re.fill(0);
    this.im.fill(0);
    this.left = this.right = 0;
  }
}
