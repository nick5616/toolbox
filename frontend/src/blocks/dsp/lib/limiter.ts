/**
 * Look-ahead peak limiter, stereo-linked, "true-peak-ish": it also looks at the
 * points between samples. The output never exceeds the ceiling, and while
 * nothing is over it the signal passes bit for bit, only `latency` samples late.
 */
import { smoothCoef } from "./math";

export class Limiter {
  /** Samples of delay between input and output. */
  readonly latency: number;
  /** Gain applied to the last sample (for meters), 0..1. */
  gain = 1;
  private readonly L: number;
  private readonly W: number;
  private readonly dl: Float32Array;
  private readonly dr: Float32Array;
  private readonly qv: Float64Array; // sliding-minimum deque
  private readonly qt: Int32Array;
  private head = 0;
  private tail = 0;
  private t = 0;
  private d = 0;
  private readonly box: Float64Array;
  private bi = 0;
  private sum: number;
  private dirty = 0; // entries of box below 1
  private held = 1;
  private readonly x = new Float64Array(8); // last 4 samples per channel
  private release = 0;
  private releaseSec = -1;

  constructor(
    private readonly sampleRate: number,
    lookaheadSec = 0.0015,
  ) {
    this.L = Math.max(8, Math.round(lookaheadSec * sampleRate));
    this.W = this.L + 3;
    this.latency = this.L + 1;
    this.dl = new Float32Array(this.latency);
    this.dr = new Float32Array(this.latency);
    this.qv = new Float64Array(this.W + 1);
    this.qt = new Int32Array(this.W + 1);
    this.box = new Float64Array(this.L).fill(1);
    this.sum = this.L;
  }

  /** Processes in place or into other arrays. */
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array, n: number, ceiling: number, releaseSec = 0.12): void {
    if (releaseSec !== this.releaseSec) {
      this.releaseSec = releaseSec;
      this.release = smoothCoef(releaseSec, this.sampleRate);
    }
    const x = this.x;
    const cap = this.W + 1;
    for (let i = 0; i < n; i++) {
      const l = inL[i] as number;
      const r = inR[i] as number;
      let peak = Math.max(Math.abs(l), Math.abs(r));
      for (let c = 0; c < 2; c++) {
        const o = c * 4;
        x[o] = x[o + 1]!;
        x[o + 1] = x[o + 2]!;
        x[o + 2] = x[o + 3]!;
        x[o + 3] = c === 0 ? l : r;
        const x0 = x[o]!;
        const x1 = x[o + 1]!;
        const x2 = x[o + 2]!;
        const x3 = x[o + 3]!;
        // Inter-sample points only matter near the ceiling.
        if (Math.abs(x1) + Math.abs(x2) > ceiling) {
          const mid = Math.abs(-0.0625 * (x0 + x3) + 0.5625 * (x1 + x2));
          const q1 = Math.abs(-0.0703125 * x0 + 0.8671875 * x1 + 0.2265625 * x2 - 0.0234375 * x3);
          const q3 = Math.abs(-0.0234375 * x0 + 0.2265625 * x1 + 0.8671875 * x2 - 0.0703125 * x3);
          peak = Math.max(peak, mid, q1, q3);
        }
      }
      const need = peak > ceiling ? ceiling / peak : 1;
      const t = this.t++;
      while (this.tail !== this.head && this.qv[(this.tail + cap - 1) % cap]! >= need) this.tail = (this.tail + cap - 1) % cap;
      this.qv[this.tail] = need;
      this.qt[this.tail] = t;
      this.tail = (this.tail + 1) % cap;
      if (this.qt[this.head]! <= t - this.W) this.head = (this.head + 1) % cap;
      const min = this.qv[this.head]!;
      let held = this.held + (1 - this.held) * this.release;
      if (held > 0.99999) held = 1;
      if (min < held) held = min;
      this.held = held;
      const old = this.box[this.bi]!;
      this.box[this.bi] = held;
      this.bi = this.bi + 1 === this.L ? 0 : this.bi + 1;
      this.sum += held - old;
      this.dirty += (held < 1 ? 1 : 0) - (old < 1 ? 1 : 0);
      if (this.dirty === 0) this.sum = this.L;
      const g = this.dirty === 0 ? 1 : Math.min(1, this.sum / this.L);
      const yl = this.dl[this.d]!;
      const yr = this.dr[this.d]!;
      this.dl[this.d] = l;
      this.dr[this.d] = r;
      this.d = this.d + 1 === this.latency ? 0 : this.d + 1;
      if (g === 1) {
        outL[i] = yl;
        outR[i] = yr;
      } else {
        // The last hair of rounding is clamped.
        outL[i] = Math.max(-ceiling, Math.min(ceiling, yl * g));
        outR[i] = Math.max(-ceiling, Math.min(ceiling, yr * g));
      }
      this.gain = g;
    }
  }

  reset(): void {
    this.dl.fill(0);
    this.dr.fill(0);
    this.box.fill(1);
    this.x.fill(0);
    this.head = this.tail = this.t = this.d = this.bi = this.dirty = 0;
    this.sum = this.L;
    this.held = this.gain = 1;
  }
}
