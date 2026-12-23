/**
 * A sound's level over time in three bands, for the pictures and the overview
 * strip. Its tempo and chords come from the app's own analysis (files.ts).
 */
import type { Levels } from "@/blocks/live-audio/types";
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
