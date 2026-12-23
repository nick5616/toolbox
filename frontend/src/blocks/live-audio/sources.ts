/**
 * Reading clips out of 16-bit buffers: varispeed (windowed-sinc, with lower
 * cutoffs when sped up so it doesn't alias), reverse, loops with a short
 * crossfade at a seam that needs one, gain envelopes and equal-power fades.
 */
import type { PcmBuffer, SoundClip, SoundPoint } from "./types";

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

/** One sample of a channel at a fractional frame (16-bit units). */
export function readAt(data: Int16Array, frame: number, table: Float32Array): number {
  const i = Math.floor(frame);
  const frac = frame - i;
  if (frac === 0 && table === tables?.[0]) return i >= 0 && i < data.length ? data[i]! : 0;
  const ph = frac * PHASES;
  const p = Math.floor(ph);
  const a = ph - p;
  const o = p * TAPS;
  const o2 = o + TAPS;
  const first = i - (HALF - 1);
  let sum = 0;
  if (first >= 0 && first + TAPS <= data.length) {
    for (let k = 0; k < TAPS; k++) {
      const c = table[o + k]!;
      sum += data[first + k]! * (c + (table[o2 + k]! - c) * a);
    }
  } else {
    for (let k = 0; k < TAPS; k++) {
      const j = first + k;
      if (j < 0 || j >= data.length) continue;
      const c = table[o + k]!;
      sum += data[j]! * (c + (table[o2 + k]! - c) * a);
    }
  }
  return sum;
}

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
}

export function makeClip(c: SoundClip, buf: PcmBuffer, planSeconds: number): Clip {
  const sr = buf.sampleRate;
  const rate = c.rate > 0 ? c.rate : 1;
  const inF = Math.round(c.inSec * sr);
  const loopF = c.loopSec > 0 ? Math.max(2, Math.round(c.loopSec * sr)) : 0;
  const span = loopF || Math.round(c.sec * rate * sr);
  let seamF = 0;
  if (loopF) {
    // Seamless if what would naturally follow the loop is what does follow it.
    let jump = 0;
    for (const ch of buf.channels) {
      const after = inF + loopF < ch.length ? ch[inF + loopF]! : (ch[ch.length - 1] ?? 0);
      jump = Math.max(jump, Math.abs(after - (ch[inF] ?? 0)) / 32768);
    }
    if (jump > 0.015) seamF = Math.min(Math.round(0.004 * sr), loopF >> 2);
  }
  const end = c.atSec + c.sec;
  return {
    id: c.id,
    buf,
    atSec: c.atSec,
    sec: c.sec,
    rate,
    reverse: c.reverse,
    start: c.reverse ? inF + span - 1 : inF,
    loopF,
    seamF,
    env: c.env && c.env.length ? [...c.env].sort((a, b) => a.sec - b.sec) : null,
    fadeIn: Math.max(0, c.fadeIn),
    fadeOut: Math.max(0, c.fadeOut),
    endSec: planSeconds > 0 && end > planSeconds + 1e-4 ? planSeconds : Infinity,
  };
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
  const sr = c.buf.sampleRate;
  const chL = c.buf.channels[0]!;
  const chR = c.buf.channels[1] ?? chL;
  let step = dt * c.rate * sr;
  if (Math.abs(step - 1) < 1e-9) step = 1;
  /** Source frames travelled at output frame 0. */
  let off0 = (pos - c.atSec) * c.rate * sr;
  if (Math.abs(off0 - Math.round(off0)) < 1e-3) off0 = Math.round(off0);
  const dir = c.reverse ? -1 : 1;
  const table = tableFor(step);
  const shaped = c.env !== null || c.fadeIn > 0 || c.fadeOut > 0 || c.endSec !== Infinity;

  if (!shaped && !c.loopF && step === 1 && Number.isInteger(off0) && w === 1 && dw === 0) {
    for (; i < i1; i++) {
      const f = c.start + dir * (off0 + i);
      if (f < 0 || f >= chL.length) continue;
      outL[from + i]! += chL[f]! / 32768;
      outR[from + i]! += chR[f]! / 32768;
    }
    return;
  }

  for (; i < i1; i++) {
    let off = off0 + i * step;
    if (off < 0) off = 0;
    if (c.loopF) off %= c.loopF;
    const frame = c.start + dir * off;
    let l = readAt(chL, frame, table);
    let r = chR === chL ? l : readAt(chR, frame, table);
    if (c.seamF && off > c.loopF - c.seamF) {
      // Blend into what leads up to the loop start, so the jump back is smooth.
      const k = 1 - (c.loopF - off) / c.seamF;
      const pre = frame - dir * c.loopF;
      const has = pre >= 0 && pre < chL.length;
      const pl = has ? readAt(chL, pre, table) : 0;
      const pr = has ? (chR === chL ? pl : readAt(chR, pre, table)) : 0;
      l += (pl - l) * k;
      r += (pr - r) * k;
    }
    let g = (w + dw * i) / 32768;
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
