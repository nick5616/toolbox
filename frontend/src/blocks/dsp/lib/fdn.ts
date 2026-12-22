/**
 * A feedback delay network reverb core: four input diffusers, eight modulated
 * delay lines mixed by a Hadamard matrix, with damping in the loop. Lines do
 * not ring on for ever: the loop gain is set from the decay time and stays
 * below 1 (or exactly 1 when `freeze`).
 */
import { DelayLine } from "./delay";
import { flush } from "./math";

const BASE_MS = [31.71, 37.11, 41.13, 43.73, 53.03, 59.3, 66.07, 73.1];
const DIFF_MS = [4.77, 3.59, 12.73, 9.31];

/** Measured wet level (dB, noise in) by log10(decay / size): what `norm` makes up for. */
const WET_X = [-1, -0.7, -0.3, 0, 0.38, 0.78, 1.3, 1.83];
const WET_DB = [-37, -25, -16.5, -12.7, -9.2, -6.6, -4.2, -3];

function levelFor(ratio: number, brightness: number): number {
  const x = Math.log10(Math.max(0.1, ratio));
  let i = 0;
  while (i < WET_X.length - 2 && x > WET_X[i + 1]!) i++;
  const t = Math.min(1, (x - WET_X[i]!) / (WET_X[i + 1]! - WET_X[i]!));
  const db = WET_DB[i]! + (WET_DB[i + 1]! - WET_DB[i]!) * t;
  // A dark room has less to hear, but not all of what noise says it loses.
  return Math.pow(10, Math.min(24, Math.max(0, -2 - db + (1 - brightness) * 4)) / 20);
}

class Allpass {
  private line: DelayLine;
  constructor(
    private len: number,
    private g: number,
  ) {
    this.line = new DelayLine(len + 1);
  }
  tick(x: number): number {
    const d = this.line.at(this.len);
    const v = x - this.g * d;
    this.line.write(v);
    return d + this.g * v;
  }
  reset(): void {
    this.line.reset();
  }
}

export interface FdnSettings {
  /** 0.3..2: scales the line lengths (a box to a cathedral). */
  size: number;
  /** RT60 in seconds. */
  decay: number;
  /** 0..1: how much top survives each pass. */
  brightness: number;
  /** 0..1: low cut in the loop (20 to 300 Hz, it compounds on every pass), keeps long tails from booming. */
  lowCut: number;
  freeze?: boolean;
}

export class Fdn {
  /** Outputs of the last tick, levelled so long and short tails are about as loud. */
  left = 0;
  right = 0;
  private lines: DelayLine[];
  private len = new Float64Array(8);
  private gain = new Float64Array(8);
  private lp = new Float64Array(8);
  private hp = new Float64Array(8);
  private v = new Float64Array(8);
  private diffL: Allpass[];
  private diffR: Allpass[];
  private damp = 0.5;
  private cut = 0;
  private inGain = 1;
  private phase = 0;
  private modStep: number;
  private modDepth: number;
  private size = 0;
  private snap = true;
  private norm = 1;
  private decay = 0;

  constructor(private readonly sampleRate: number) {
    this.lines = BASE_MS.map((ms) => new DelayLine(Math.ceil((ms / 1000) * sampleRate * 2.05) + 64));
    const ap = (ms: number, k: number) => new Allpass(Math.max(1, Math.round((ms / 1000) * sampleRate)), k);
    this.diffL = DIFF_MS.map((ms, i) => ap(ms, i < 2 ? 0.75 : 0.625));
    this.diffR = DIFF_MS.map((ms, i) => ap(ms * 1.07, i < 2 ? 0.75 : 0.625));
    this.modStep = (2 * Math.PI * 0.63) / sampleRate;
    this.modDepth = 0.00025 * sampleRate;
    this.set({ size: 1, decay: 2, brightness: 0.5, lowCut: 0.2 });
  }

  private target(i: number): number {
    return (BASE_MS[i]! / 1000) * this.sampleRate * this.size;
  }

  set(s: FdnSettings): void {
    this.size = Math.min(2, Math.max(0.3, s.size));
    this.decay = Math.max(0.1, s.decay);
    const freeze = s.freeze === true;
    for (let i = 0; i < 8; i++) this.gain[i] = freeze ? 1 : Math.min(0.9995, Math.pow(10, (-3 * this.target(i)) / (this.decay * this.sampleRate)));
    const f = 1200 * Math.pow(15, Math.min(1, Math.max(0, s.brightness)));
    this.damp = freeze ? 1 : 1 - Math.exp((-2 * Math.PI * Math.min(f, this.sampleRate * 0.45)) / this.sampleRate);
    this.cut = freeze ? 0 : 1 - Math.exp((-2 * Math.PI * (20 + 280 * Math.min(1, Math.max(0, s.lowCut)) ** 2)) / this.sampleRate);
    this.inGain = freeze ? 0 : 1;
    if (!freeze) this.norm = levelFor(this.decay / this.size, s.brightness);
  }

  tick(l: number, r: number): void {
    let a = l * this.inGain;
    let b = r * this.inGain;
    for (let i = 0; i < 4; i++) {
      a = this.diffL[i]!.tick(a);
      b = this.diffR[i]!.tick(b);
    }
    if (this.snap) {
      for (let i = 0; i < 8; i++) this.len[i] = this.target(i);
      this.snap = false;
    }
    this.phase += this.modStep;
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
    const m = Math.sin(this.phase) * this.modDepth;
    const v = this.v;
    for (let i = 0; i < 8; i++) {
      // Lengths glide, so a moving size bends pitch instead of crackling.
      this.len[i] = this.len[i]! + (this.target(i) - this.len[i]!) * 0.00015;
      const x = this.lines[i]!.linear(this.len[i]! + (i & 1 ? m : -m) * (i < 4 ? 1 : 0.6));
      this.lp[i] = flush(this.lp[i]! + (x - this.lp[i]!) * this.damp);
      this.hp[i] = flush(this.hp[i]! + (this.lp[i]! - this.hp[i]!) * this.cut);
      v[i] = (this.cut ? this.lp[i]! - this.hp[i]! : this.lp[i]!) * this.gain[i]!;
    }
    this.left = 0.35 * this.norm * (v[0]! - v[2]! + v[4]! - v[6]!);
    this.right = 0.35 * this.norm * (v[1]! - v[3]! + v[5]! - v[7]!);
    // Fast Walsh-Hadamard, normalised.
    for (let h = 1; h < 8; h *= 2) {
      for (let i = 0; i < 8; i += h * 2) {
        for (let j = i; j < i + h; j++) {
          const x = v[j]!;
          const y = v[j + h]!;
          v[j] = x + y;
          v[j + h] = x - y;
        }
      }
    }
    const n = 1 / Math.sqrt(8);
    for (let i = 0; i < 8; i++) this.lines[i]!.write(v[i]! * n + (i & 1 ? b : a) * 0.5);
  }

  reset(): void {
    for (const l of this.lines) l.reset();
    for (const d of this.diffL) d.reset();
    for (const d of this.diffR) d.reset();
    this.lp.fill(0);
    this.hp.fill(0);
    this.left = this.right = this.phase = 0;
    this.snap = true;
  }
}
