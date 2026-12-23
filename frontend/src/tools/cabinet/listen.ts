/**
 * What the window knows about a sound before it plays: its level over time in
 * three bands (for the pictures), and for a file of your own a tempo and a chord
 * a bar (so Geode follows it). A light estimate, good enough to stay in tune.
 */
import type { Levels, SoundChord } from "@/blocks/live-audio/types";
import type { Stereo } from "./loops";

export const ENV_HZ = 60;
export interface Envelope {
  /** 4 numbers a sixtieth: rms, low, mid, high (0..1, as the device meters). */
  data: Float32Array;
  seconds: number;
}

export function envelope(s: Stereo, rate: number): Envelope {
  const hop = rate / ENV_HZ;
  const n = Math.max(1, Math.ceil(s.L.length / hop));
  const data = new Float32Array(n * 4);
  const aLo = 1 - Math.exp((-2 * Math.PI * 220) / rate);
  const aHi = 1 - Math.exp((-2 * Math.PI * 2600) / rate);
  let lo = 0;
  let hi = 0;
  for (let k = 0; k < n; k++) {
    const from = Math.floor(k * hop);
    const to = Math.min(s.L.length, Math.floor((k + 1) * hop));
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let i = from; i < to; i++) {
      const v = (s.L[i]! + s.R[i]!) * 0.5;
      lo += aLo * (v - lo);
      hi += aHi * (v - hi);
      a += v * v;
      b += lo * lo;
      c += (hi - lo) ** 2;
      d += (v - hi) ** 2;
    }
    const m = Math.max(1, to - from);
    data[k * 4] = Math.min(1, Math.sqrt(a / m) * 2.6);
    data[k * 4 + 1] = Math.min(1, Math.sqrt(b / m) * 3.2);
    data[k * 4 + 2] = Math.min(1, Math.sqrt(c / m) * 4);
    data[k * 4 + 3] = Math.min(1, Math.sqrt(d / m) * 7);
  }
  return { data, seconds: s.L.length / rate };
}

/** Adds the envelope at `sec` (power-wise) into `into` = [rms, low, mid, high]. */
export function addLevels(into: number[], env: Envelope, sec: number): void {
  if (sec < 0 || sec >= env.seconds) return;
  const k = Math.min(env.data.length / 4 - 1, Math.floor(sec * ENV_HZ)) * 4;
  for (let i = 0; i < 4; i++) into[i] = Math.hypot(into[i]!, env.data[k + i]!);
}

export const asLevels = (v: number[]): Levels => ({ rms: Math.min(1, v[0]!), peak: Math.min(1, v[0]! * 1.8), low: Math.min(1, v[1]!), mid: Math.min(1, v[2]!), high: Math.min(1, v[3]!) });

/** Beats per minute from how the loudness rises (70..170). */
export function tempoOf(env: Envelope): number {
  const n = Math.min(env.data.length / 4, ENV_HZ * 90);
  const flux = new Float32Array(n);
  for (let i = 1; i < n; i++) flux[i] = Math.max(0, env.data[i * 4]! - env.data[(i - 1) * 4]!) + Math.max(0, env.data[i * 4 + 1]! - env.data[(i - 1) * 4 + 1]!);
  let best = 120;
  let score = 0;
  for (let bpm = 70; bpm <= 170; bpm++) {
    const lag = (60 / bpm) * ENV_HZ;
    let s = 0;
    for (const mult of [1, 2, 4]) {
      const l = lag * mult;
      const li = Math.floor(l);
      const f = l - li;
      for (let i = li + 1; i < n; i++) s += (flux[i]! * (flux[i - li]! * (1 - f) + flux[i - li - 1]! * f)) / mult;
    }
    // a gentle lean towards the middle settles octave doubts
    s *= Math.exp(-(Math.log2(bpm / 115) ** 2) * 0.9);
    // a short file is usually a loop cut on the bar: favour tempos that fit it
    if (env.seconds > 3 && env.seconds <= 40) {
      const bars = (env.seconds * bpm) / 240;
      if (bars >= 0.9) s *= 1 + 0.8 * Math.exp(-(((bars - Math.round(bars)) * 4) ** 2) / 0.02);
    }
    if (s > score) {
      score = s;
      best = bpm;
    }
  }
  return best;
}

const SHAPES = [
  [0, 4, 7],
  [0, 3, 7],
];

/** A chord for each bar, from a twelve-note fold of the sound (Goertzel on a thinned copy). */
export function chordsOf(s: Stereo, rate: number, bpm: number, maxSeconds = 600): SoundChord[] {
  const thin = Math.max(1, Math.floor(rate / 8000));
  const sr = rate / thin;
  const bar = (240 / bpm) * sr;
  const total = Math.min(Math.floor(s.L.length / thin), Math.floor(maxSeconds * sr));
  // thinned once: doing it inside the twelve-note loop froze the window on long files
  const low = new Float32Array(Math.max(0, total));
  for (let i = 0; i < total; i++) {
    let v = 0;
    for (let k = 0; k < thin; k++) v += s.L[i * thin + k]!;
    low[i] = v / thin;
  }
  const out: SoundChord[] = [];
  const chroma = new Float64Array(12);
  let last = "";
  for (let start = 0; start + sr * 0.5 < total; start += bar) {
    chroma.fill(0);
    const end = Math.min(total, Math.floor(start + bar));
    for (let midi = 40; midi < 76; midi++) {
      const coef = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / sr);
      let s1 = 0;
      let s2 = 0;
      for (let i = Math.floor(start); i < end; i++) {
        const s0 = low[i]! + coef * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      chroma[midi % 12]! += Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coef * s1 * s2)) / (end - start);
    }
    let best = 0;
    let score = -1;
    for (let k = 0; k < 24; k++) {
      const r = k % 12;
      const shape = SHAPES[k < 12 ? 0 : 1]!;
      const v = chroma[r]! * 1.25 + chroma[(r + shape[1]!) % 12]! + chroma[(r + shape[2]!) % 12]! * 0.9;
      if (v > score) {
        score = v;
        best = k;
      }
    }
    if (score < 1e-4) continue;
    const root = 48 + (best % 12);
    const notes = [root, root + (best < 12 ? 4 : 3), root + 7, root + 12];
    const key = notes.join();
    if (key !== last) out.push({ sec: start / sr, notes });
    last = key;
  }
  return out;
}
