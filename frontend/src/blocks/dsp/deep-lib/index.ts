/** What the Deep End's devices share: a tape to read back, a pitch, a chord. */
import type { DspBlock } from "../../live-audio/types";

export const copy = (b: DspBlock): void => {
  for (let i = 0; i < b.n; i++) {
    b.out.L[i] = b.in.L[i]!;
    b.out.R[i] = b.in.R[i]!;
  }
};

/** A stereo ring addressed by absolute sample number. */
export class Ring {
  readonly L: Float32Array;
  readonly R: Float32Array;
  /** Samples written since reset. */
  w = 0;
  constructor(readonly size: number) {
    this.L = new Float32Array(size);
    this.R = new Float32Array(size);
  }
  push(l: number, r: number): void {
    const i = this.w % this.size;
    this.L[i] = l;
    this.R[i] = r;
    this.w++;
  }
  /** Linear read at an absolute position; silence outside what is held. */
  read(c: Float32Array, pos: number): number {
    const i = Math.floor(pos);
    if (i < 0 || i >= this.w - 1 || i <= this.w - this.size) return i === this.w - 1 && i >= 0 ? c[i % this.size]! : 0;
    const f = pos - i;
    const a = c[i % this.size]!;
    return a + (c[(i + 1) % this.size]! - a) * f;
  }
  reset(): void {
    this.L.fill(0);
    this.R.fill(0);
    this.w = 0;
  }
}

/** The pitch of `n` samples of mono, in Hz (0 = no clear pitch). Decimates to about 6 kHz. */
export class Pitch {
  private readonly d: Float32Array;
  private readonly step: number;
  private readonly rate: number;
  private readonly nsdf: Float32Array;
  private readonly lo: number;
  private readonly hi: number;
  constructor(sampleRate: number) {
    this.step = Math.max(1, Math.round(sampleRate / 6000));
    this.rate = sampleRate / this.step;
    this.d = new Float32Array(512);
    this.lo = Math.floor(this.rate / 900);
    this.hi = Math.ceil(this.rate / 60);
    this.nsdf = new Float32Array(this.hi + 2);
  }
  /** Reads `buf` (a ring of length `size`) ending just before `end`. */
  of(buf: Float32Array, end: number, size: number): number {
    const d = this.d;
    const n = 384;
    const from = end - n * this.step;
    let power = 0;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < this.step; k++) {
        const at = from + i * this.step + k;
        if (at >= 0) s += buf[at % size]!;
      }
      d[i] = s / this.step;
      power += d[i]! * d[i]!;
    }
    if (power / n < 1e-6) return 0;
    const ns = this.nsdf;
    let best = 0;
    for (let lag = this.lo; lag <= this.hi; lag++) {
      let c = 0;
      let m = 0;
      for (let i = 0; i < n - lag; i++) {
        c += d[i]! * d[i + lag]!;
        m += d[i]! * d[i]! + d[i + lag]! * d[i + lag]!;
      }
      const v = m > 0 ? (2 * c) / m : 0;
      ns[lag] = v;
      if (v > best) best = v;
    }
    if (best < 0.6) return 0;
    for (let lag = this.lo + 1; lag < this.hi; lag++) {
      const v = ns[lag]!;
      if (v >= best * 0.9 && v >= ns[lag - 1]! && v >= ns[lag + 1]!) {
        const a = ns[lag - 1]!;
        const c = ns[lag + 1]!;
        const den = a - 2 * v + c;
        const off = den ? (0.5 * (a - c)) / den : 0;
        return this.rate / (lag + off);
      }
    }
    return 0;
  }
}

export const hzToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

/** Semitones from `midi` to the chord tone `degree` steps away from the nearest one. 0 with no chord. */
export function toChord(midi: number, chord: readonly number[], degree = 0): number {
  if (!chord.length) return 0;
  const tones: number[] = [];
  const oct = Math.floor(midi / 12);
  for (let o = oct - 2; o <= oct + 2; o++) {
    for (const n of chord) {
      const t = o * 12 + (((n % 12) + 12) % 12);
      if (!tones.includes(t)) tones.push(t);
    }
  }
  tones.sort((a, b) => a - b);
  let best = 0;
  for (let i = 1; i < tones.length; i++) if (Math.abs(tones[i]! - midi) < Math.abs(tones[best]! - midi)) best = i;
  return tones[Math.max(0, Math.min(tones.length - 1, best + degree))]! - midi;
}

export const smooth = (a: number, b: number, x: number): number => {
  const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
  return t * t * (3 - 2 * t);
};
