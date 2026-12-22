/**
 * Pitch shifters, one per channel. `PhaseVocoder` is the clean one (peak-locked
 * phase vocoder after Laroche and Dolson; about 43 ms late at 48 kHz).
 * `GrainShifter` is the quick one (two crossfading taps on a delay line; a
 * little grainy, about 25 ms late).
 */
import { DelayLine } from "./delay";
import { FFT } from "./fft";
import { hann } from "./math";

const TAU = Math.PI * 2;

export class PhaseVocoder {
  /** Frequency ratio: 2 = an octave up. Takes effect at the next frame. */
  ratio = 1;
  /** Samples between input and output. */
  readonly latency: number;
  private readonly hop: number;
  private readonly fft: FFT;
  private readonly window: Float32Array;
  private readonly inBuf: Float32Array;
  private readonly outBuf: Float32Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly outRe: Float64Array;
  private readonly outIm: Float64Array;
  private readonly mag: Float64Array;
  private readonly phase: Float64Array;
  private readonly last: Float64Array;
  private readonly theta: Float64Array;
  private readonly next: Float64Array;
  private readonly peaks: Int32Array;
  private pos = 0; // write position in the frame ring
  private count = 0;

  constructor(readonly size = 2048) {
    this.hop = size / 4;
    this.latency = size;
    this.fft = new FFT(size);
    this.window = hann(size);
    this.inBuf = new Float32Array(size);
    this.outBuf = new Float32Array(size);
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.outRe = new Float64Array(size);
    this.outIm = new Float64Array(size);
    const half = size / 2 + 1;
    this.mag = new Float64Array(half);
    this.phase = new Float64Array(half);
    this.last = new Float64Array(half);
    this.theta = new Float64Array(half);
    this.next = new Float64Array(half);
    this.peaks = new Int32Array(half);
  }

  tick(x: number): number {
    const y = this.outBuf[this.pos]!;
    this.outBuf[this.pos] = 0;
    this.inBuf[this.pos] = x;
    this.pos = (this.pos + 1) % this.size;
    if (++this.count === this.hop) {
      this.count = 0;
      this.frame();
    }
    return y;
  }

  private frame(): void {
    const n = this.size;
    const half = n / 2 + 1;
    const { re, im, outRe, outIm, mag, phase, last, theta, next, peaks } = this;
    for (let i = 0; i < n; i++) {
      re[i] = this.inBuf[(this.pos + i) % n]! * this.window[i]!;
      im[i] = 0;
    }
    this.fft.transform(re, im);
    for (let k = 0; k < half; k++) {
      mag[k] = Math.hypot(re[k]!, im[k]!);
      phase[k] = Math.atan2(im[k]!, re[k]!);
    }
    let np = 0;
    for (let k = 1; k < half - 1; k++) {
      const m = mag[k]!;
      if (m > 1e-7 && m > mag[k - 1]! && m >= mag[k + 1]! && (k < 2 || m > mag[k - 2]!) && (k > half - 3 || m >= mag[k + 2]!)) peaks[np++] = k;
    }
    outRe.fill(0);
    outIm.fill(0);
    next.fill(0);
    const ratio = Math.min(4, Math.max(0.25, this.ratio));
    let lo = 0;
    for (let p = 0; p < np; p++) {
      const k = peaks[p]!;
      // Each peak owns the bins out to halfway to its neighbours.
      const hi = p === np - 1 ? half : Math.floor((k + peaks[p + 1]!) / 2) + 1;
      const expected = (TAU * k * this.hop) / n;
      let dev = phase[k]! - last[k]! - expected;
      dev -= TAU * Math.round(dev / TAU);
      const advance = expected + dev; // radians per hop, the peak's true frequency
      const shift = Math.round((advance / (TAU * this.hop)) * n * (ratio - 1));
      const rot = ratio === 1 ? 0 : theta[k]! + advance * (ratio - 1);
      const wrapped = rot - TAU * Math.round(rot / TAU);
      const c = Math.cos(wrapped);
      const s = Math.sin(wrapped);
      for (let j = lo; j < hi; j++) {
        next[j] = wrapped;
        const t = j + shift;
        if (t < 0 || t >= half) continue;
        outRe[t] = outRe[t]! + re[j]! * c - im[j]! * s;
        outIm[t] = outIm[t]! + re[j]! * s + im[j]! * c;
      }
      lo = hi;
    }
    last.set(phase);
    theta.set(next);
    for (let k = 1; k < n / 2; k++) {
      outRe[n - k] = outRe[k]!;
      outIm[n - k] = -outIm[k]!;
    }
    outIm[0] = 0;
    outIm[n / 2] = 0;
    this.fft.transform(outRe, outIm, true);
    // Hann in and out at a quarter hop adds up to 1.5.
    for (let i = 0; i < n; i++) {
      const at = (this.pos + i) % n;
      this.outBuf[at] = this.outBuf[at]! + (outRe[i]! * this.window[i]!) / 1.5;
    }
  }

  reset(): void {
    this.inBuf.fill(0);
    this.outBuf.fill(0);
    this.last.fill(0);
    this.theta.fill(0);
    this.pos = this.count = 0;
  }
}

export class GrainShifter {
  ratio = 1;
  private readonly line: DelayLine;
  private readonly len: number;
  private phase = 0;

  constructor(sampleRate: number, grainSec = 0.045) {
    this.len = Math.round(sampleRate * grainSec);
    this.line = new DelayLine(this.len + 16);
  }

  tick(x: number): number {
    this.line.write(x);
    this.phase += (1 - this.ratio) / this.len;
    this.phase -= Math.floor(this.phase);
    const a = this.phase;
    const b = a < 0.5 ? a + 0.5 : a - 0.5;
    const wa = 0.5 - 0.5 * Math.cos(TAU * a);
    return this.line.hermite(2 + a * this.len) * wa + this.line.hermite(2 + b * this.len) * (1 - wa);
  }

  reset(): void {
    this.line.reset();
    this.phase = 0;
  }
}
