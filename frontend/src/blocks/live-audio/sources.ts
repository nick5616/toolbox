/**
 * Reading clips out of 16-bit buffers: varispeed (windowed-sinc, with lower
 * cutoffs when sped up so it doesn't alias), reverse, loops with a short
 * crossfade at a seam that needs one, gain envelopes and equal-power fades.
 */
import { PIECE_MARGIN, type PcmBuffer, type SoundClip, type SoundPoint } from "./types";

const TAPS = 16;
const HALF = TAPS / 2;
const PHASES = 256;
/** Cutoffs (of the source's Nyquist) for reading faster than recorded. */
const CUTOFFS = [1, 0.82, 0.66, 0.52, 0.4, 0.3, 0.22] as const;

function bessel0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 24; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

let tables: Float32Array[] | null = null;

function sincTables(): Float32Array[] {
  if (tables) return tables;
  const beta = 7.5;
  const norm = bessel0(beta);
  tables = CUTOFFS.map((c) => {
    const cut = c === 1 ? 0.97 : c * 0.95;
    const t = new Float32Array((PHASES + 1) * TAPS);
    for (let p = 0; p <= PHASES; p++) {
      const frac = p / PHASES;
      let sum = 0;
      for (let k = 0; k < TAPS; k++) {
        const x = k - (HALF - 1) - frac;
        const w = bessel0(beta * Math.sqrt(Math.max(0, 1 - (x / HALF) ** 2))) / norm;
        const s = x === 0 ? cut : Math.sin(Math.PI * cut * x) / (Math.PI * x);
        t[p * TAPS + k] = s * w;
        sum += s * w;
      }
      for (let k = 0; k < TAPS; k++) t[p * TAPS + k]! /= sum;
    }
    return t;
  });
  return tables;
}

/** The table for reading `step` source frames per output frame. */
export function tableFor(step: number): Float32Array {
  const want = 1 / Math.max(1, Math.abs(step));
  let i = 0;
  while (i < CUTOFFS.length - 1 && CUTOFFS[i]! > want + 1e-6) i++;
  return sincTables()[i]!;
}

/**
 * One sample at a fractional frame (16-bit units). `data` holds one sample every
 * `stride` from `offset`, and starts at frame `base` of the file.
 */
export function readAt(data: Int16Array, frame: number, table: Float32Array, stride = 1, offset = 0, base = 0): number {
  const whole = Math.floor(frame);
  const frac = frame - whole;
  const i = whole - base;
  const len = stride === 1 ? data.length : (data.length / stride) | 0;
  if (frac === 0 && table === tables?.[0]) return i >= 0 && i < len ? data[i * stride + offset]! : 0;
  const ph = frac * PHASES;
  const p = Math.floor(ph);
  const a = ph - p;
  const o = p * TAPS;
  const o2 = o + TAPS;
  const first = i - (HALF - 1);
  let sum = 0;
  if (first >= 0 && first + TAPS <= len) {
    let at = first * stride + offset;
    for (let k = 0; k < TAPS; k++, at += stride) {
      const c = table[o + k]!;
      sum += data[at]! * (c + (table[o2 + k]! - c) * a);
    }
  } else {
    for (let k = 0; k < TAPS; k++) {
      const j = first + k;
      if (j < 0 || j >= len) continue;
      const c = table[o + k]!;
      sum += data[j * stride + offset]! * (c + (table[o2 + k]! - c) * a);
    }
  }
  return sum;
}

const EMPTY = new Int16Array(0);

/** Where a clip is reading: one piece of its file, or the whole of it. */
export class View {
  L: Int16Array = EMPTY;
  R: Int16Array = EMPTY;
  stride = 1;
  right = 0;
  base = 0;
  /** The frames it can be trusted for. */
  lo = 0;
  hi = -1;
  k = -1;

  /**
   * Points at what holds frame `i`: 1 = it's here, 0 = only the neighbouring
   * piece's margin (fade out), -1 = nothing (`k` is the piece that is wanted).
   */
  point(buf: PcmBuffer, i: number): number {
    const pieces = buf.pieces;
    if (!pieces) {
      this.L = buf.channels[0]!;
      this.R = buf.channels[1] ?? this.L;
      this.lo = -Infinity;
      this.hi = Infinity;
      return 1;
    }
    if (i >= this.lo && i <= this.hi && this.L === pieces[this.k]) return 1;
    const hop = buf.hop!;
    const last = Math.max(0, Math.ceil(buf.frames / hop) - 1);
    const k = Math.max(0, Math.min(last, Math.floor(i / hop)));
    let d = pieces[k];
    if (d) {
      this.set(buf, d, k);
      this.lo = k === 0 ? -Infinity : k * hop;
      this.hi = k === last ? Infinity : (k + 1) * hop - 1;
      return 1;
    }
    let near = -1;
    if (k > 0 && pieces[k - 1] && i < k * hop + PIECE_MARGIN - HALF) near = k - 1;
    else if (k < last && pieces[k + 1] && i >= (k + 1) * hop - PIECE_MARGIN + HALF) near = k + 1;
    this.hi = -1;
    this.lo = 0;
    if (near < 0) {
      this.k = k;
      return -1;
    }
    d = pieces[near]!;
    this.set(buf, d, near);
    this.k = k;
    return 0;
  }

  private set(buf: PcmBuffer, d: Int16Array, k: number): void {
    this.L = this.R = d;
    this.stride = buf.nch!;
    this.right = buf.nch! - 1;
    this.base = Math.max(0, k * buf.hop! - PIECE_MARGIN);
    this.k = k;
  }

  /** Lets go of the piece, so it can be freed. */
  clear(): void {
    this.L = this.R = EMPTY;
    this.hi = -1;
    this.lo = 0;
  }
}

/** Frames of the fade when a piece is missing, or arrives. */
const GATE_STEP = 1 / 240;

/** A clip made ready for the audio thread. */
export interface Clip {
  id: string;
  buf: PcmBuffer;
  atSec: number;
  sec: number;
  rate: number;
  reverse: boolean;
  /** Source frame where reading starts (forward) or the last frame read first (reverse). */
  start: number;
  /** Loop length in source frames; 0 = none. */
  loopF: number;
  /** Seam crossfade in source frames; 0 = the loop is already seamless. */
  seamF: number;
  env: SoundPoint[] | null;
  fadeIn: number;
  fadeOut: number;
  /** Cut short by the end of the plan: fade there. */
  endSec: number;
  view: View;
  /** Reads what leads up to a loop's start. */
  seamView: View;
  /** 0 while its sound isn't here. */
  gate: number;
  /** The piece it went without in the last read, or -1. */
  missed: number;
}

export function makeClip(c: SoundClip, buf: PcmBuffer, planSeconds: number): Clip {
  const sr = buf.sampleRate;
  const rate = c.rate > 0 ? c.rate : 1;
  const inF = Math.round(c.inSec * sr);
  const loopF = c.loopSec > 0 ? Math.max(2, Math.round(c.loopSec * sr)) : 0;
  const span = loopF || Math.round(c.sec * rate * sr);
  const end = c.atSec + c.sec;
  const made: Clip = {
    id: c.id,
    buf,
    atSec: c.atSec,
    sec: c.sec,
    rate,
    reverse: c.reverse,
    start: c.reverse ? inF + span - 1 : inF,
    loopF,
    seamF: loopF ? -1 : 0,
    view: new View(),
    seamView: new View(),
    gate: 1,
    missed: -1,
    env: c.env && c.env.length ? [...c.env].sort((a, b) => a.sec - b.sec) : null,
    fadeIn: Math.max(0, c.fadeIn),
    fadeOut: Math.max(0, c.fadeOut),
    endSec: planSeconds > 0 && end > planSeconds + 1e-4 ? planSeconds : Infinity,
  };
  if (loopF) seam(made);
  return made;
}

/** A raw sample, or NaN while its piece isn't here. */
function sample(c: Clip, ch: number, i: number): number {
  const v = c.seamView;
  if (v.point(c.buf, i) !== 1) return NaN;
  const d = c.buf.pieces ? v.L : (c.buf.channels[ch] ?? v.L);
  const at = (i - v.base) * v.stride + (c.buf.pieces ? Math.min(ch, v.right) : 0);
  return d[at] ?? 0;
}

/** Seamless if what would naturally follow the loop is what does follow it. Decided once both ends are here. */
function seam(c: Clip): void {
  const inF = c.reverse ? c.start - (c.loopF - 1) : c.start;
  const channels = c.buf.pieces ? c.buf.nch! : c.buf.channels.length;
  let jump = 0;
  for (let ch = 0; ch < channels; ch++) {
    const after = sample(c, ch, Math.min(inF + c.loopF, c.buf.frames - 1));
    const first = inF < c.buf.frames ? sample(c, ch, inF) : 0;
    if (Number.isNaN(after) || Number.isNaN(first)) return;
    jump = Math.max(jump, Math.abs(after - first) / 32768);
  }
  c.seamF = jump > 0.015 ? Math.min(Math.round(0.004 * c.buf.sampleRate), c.loopF >> 2) : 0;
}

/** Linear interpolation through sorted points; flat outside them. */
export function curveAt(points: readonly SoundPoint[], sec: number): number {
  const n = points.length;
  const first = points[0]!;
  if (sec <= first.sec) return first.v;
  const last = points[n - 1]!;
  if (sec >= last.sec) return last.v;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.sec <= sec) lo = mid;
    else hi = mid;
  }
  const a = points[lo]!;
  const b = points[hi]!;
  return b.sec === a.sec ? b.v : a.v + ((b.v - a.v) * (sec - a.sec)) / (b.sec - a.sec);
}

const HALF_PI = Math.PI / 2;

/**
 * Adds a clip into outL/outR for `n` frames from `from`. Timeline time of frame
 * i is pos + i * dt. The weight goes w, w + dw, … (transport crossfades).
 */
export function addClip(c: Clip, outL: Float32Array, outR: Float32Array, from: number, n: number, pos: number, dt: number, w: number, dw: number): void {
  if (dt <= 0) return;
  const end = Math.min(c.atSec + c.sec, c.endSec);
  if (pos >= end || pos + n * dt <= c.atSec) return;
  let i = Math.max(0, Math.ceil((c.atSec - pos) / dt - 1e-6));
  const i1 = Math.min(n, Math.ceil((end - pos) / dt - 1e-6));
  if (i >= i1) return;
  const buf = c.buf;
  const sr = buf.sampleRate;
  const frames = buf.frames;
  const v = c.view;
  if (c.seamF < 0) seam(c);
  c.missed = -1;
  let step = dt * c.rate * sr;
  if (Math.abs(step - 1) < 1e-9) step = 1;
  /** Source frames travelled at output frame 0. */
  let off0 = (pos - c.atSec) * c.rate * sr;
  if (Math.abs(off0 - Math.round(off0)) < 1e-3) off0 = Math.round(off0);
  const dir = c.reverse ? -1 : 1;
  const table = tableFor(step);
  const shaped = c.env !== null || c.fadeIn > 0 || c.fadeOut > 0 || c.endSec !== Infinity;

  if (!shaped && !c.loopF && step === 1 && Number.isInteger(off0) && w === 1 && dw === 0 && c.gate === 1) {
    while (i < i1) {
      const f = c.start + dir * (off0 + i);
      if (f < 0 || f >= frames) {
        i++;
        continue;
      }
      if (v.point(buf, f) !== 1) break; // the general path fades it
      const run = dir > 0 ? Math.min(v.hi, frames - 1) - f : f - Math.max(v.lo, 0);
      const last = Math.min(i1, i + run + 1);
      const { L, R, stride, right, base } = v;
      for (; i < last; i++) {
        const at = (c.start + dir * (off0 + i) - base) * stride;
        outL[from + i]! += L[at]! / 32768;
        outR[from + i]! += R[at + right]! / 32768;
      }
    }
    if (i >= i1) return;
  }

  for (; i < i1; i++) {
    let off = off0 + i * step;
    if (off < 0) off = 0;
    if (c.loopF) off %= c.loopF;
    const frame = c.start + dir * off;
    const have = v.point(buf, Math.floor(frame));
    if (have === 1) {
      if (c.gate < 1) c.gate = Math.min(1, c.gate + GATE_STEP);
    } else {
      // past either end of the file there is nothing to wait for
      if (frame >= 0 && frame < frames) c.missed = v.k;
      c.gate = have === 0 ? Math.max(0, c.gate - GATE_STEP) : 0;
      if (c.gate === 0) continue;
    }
    const mono = v.L === v.R && v.right === 0;
    let l = readAt(v.L, frame, table, v.stride, 0, v.base);
    let r = mono ? l : readAt(v.R, frame, table, v.stride, v.right, v.base);
    if (c.seamF > 0 && off > c.loopF - c.seamF) {
      // Blend into what leads up to the loop start, so the jump back is smooth.
      const k = 1 - (c.loopF - off) / c.seamF;
      const pre = frame - dir * c.loopF;
      const s = c.seamView;
      const has = pre >= 0 && pre < frames && s.point(buf, Math.floor(pre)) === 1;
      const pl = has ? readAt(s.L, pre, table, s.stride, 0, s.base) : 0;
      const pr = has ? (mono ? pl : readAt(s.R, pre, table, s.stride, s.right, s.base)) : 0;
      l += (pl - l) * k;
      r += (pr - r) * k;
    }
    let g = ((w + dw * i) / 32768) * c.gate;
    if (shaped) {
      const local = pos + i * dt - c.atSec;
      if (c.env) g *= curveAt(c.env, local);
      if (c.fadeIn > 0 && local < c.fadeIn) g *= Math.sin((Math.max(0, local) / c.fadeIn) * HALF_PI);
      const rem = c.sec - local;
      if (c.fadeOut > 0 && rem < c.fadeOut) g *= Math.sin((Math.max(0, rem) / c.fadeOut) * HALF_PI);
      if (c.endSec !== Infinity) g *= Math.min(1, Math.max(0, (c.endSec - (pos + i * dt)) / 0.005));
    }
    outL[from + i]! += l * g;
    outR[from + i]! += r * g;
  }
}

/** A piece of a file that will be read, and in how many seconds. */
export type Want = (buf: PcmBuffer, piece: number, urgency: number) => void;

/** What clip `c` reads between timeline seconds `a` and `b`, heard from `soon` seconds on. */
export function wantClip(c: Clip, a: number, b: number, soon: number, emit: Want): void {
  const buf = c.buf;
  if (!buf.pieces) return;
  const from = Math.max(a, c.atSec);
  const to = Math.min(b, c.atSec + c.sec, c.endSec);
  if (to <= from) return;
  const perSec = c.rate * buf.sampleRate;
  const hop = buf.hop!;
  const last = Math.max(0, Math.ceil(buf.frames / hop) - 1);
  const dir = c.reverse ? -1 : 1;
  const wait = soon + from - a;
  /** Offsets [p, q] of the source, the first heard `after` seconds in. */
  const run = (p: number, q: number, after: number) => {
    const lo = Math.max(0, Math.min(c.start + dir * p, c.start + dir * q) - HALF);
    const hi = Math.max(c.start + dir * p, c.start + dir * q) + HALF;
    const k0 = Math.min(last, Math.floor(lo / hop));
    const k1 = Math.min(last, Math.floor(hi / hop));
    for (let k = k0; k <= k1; k++) {
      const ahead = dir > 0 ? Math.max(0, k * hop - (c.start + p)) : Math.max(0, c.start - p - (k + 1) * hop);
      emit(buf, k, wait + after + ahead / perSec);
    }
  };
  let x = (from - c.atSec) * perSec;
  let y = (to - c.atSec) * perSec;
  if (!c.loopF) return run(x, y, 0);
  const whole = y - x >= c.loopF;
  x %= c.loopF;
  y = whole ? x + c.loopF : x + Math.min(y - (from - c.atSec) * perSec, c.loopF);
  const parts: Array<[number, number, number]> = whole ? [[x, c.loopF, 0], [0, x, (c.loopF - x) / perSec]] : y <= c.loopF ? [[x, y, 0]] : [[x, c.loopF, 0], [0, y - c.loopF, (c.loopF - x) / perSec]];
  for (const [p, q, after] of parts) {
    run(p, q, after);
    if (c.seamF !== 0) run(p - c.loopF, q - c.loopF, after);
  }
}
