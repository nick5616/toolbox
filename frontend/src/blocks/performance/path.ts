/**
 * A move's path and the edits made to it. The rule shared with Go
 * (modules/jam/moves.go `faithful`): while the curve is still a faithful
 * simplification of the raw path, the raw path is what plays. Every edit works
 * on the playing path, so the feel survives being stretched and re-aimed.
 */
import type { Move, Point, TempoPoint } from "./types";

export const SIMPLIFY_ERROR = 0.005;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function lerpAt(a: Point, b: Point, t: number): number {
  if (b.t <= a.t) return b.v;
  return a.v + (b.v - a.v) * clamp01((t - a.t) / (b.t - a.t));
}

export function faithful(curve: readonly Point[], raw: readonly Point[]): boolean {
  if (!raw.length || !curve.length || curve.length > raw.length) return false;
  let j = 0;
  for (let i = 0; i < curve.length; i++) {
    const c = curve[i]!;
    while (j < raw.length && (Math.abs(raw[j]!.t - c.t) > 1e-9 || Math.abs(raw[j]!.v - c.v) > 1e-9)) {
      if (i === 0) return false;
      if (Math.abs(raw[j]!.v - lerpAt(curve[i - 1]!, c, raw[j]!.t)) > SIMPLIFY_ERROR * 1.2) return false;
      j++;
    }
    if (j === raw.length) return false;
    j++;
  }
  return j === raw.length;
}

export function playingPath(m: Move): Point[] {
  if (faithful(m.curve, m.raw)) return m.raw;
  return m.curve.length ? m.curve : [{ t: 0, v: m.to }];
}

/** The value at 0..1 of the move (held before the first and after the last point). */
export function valueAt(path: readonly Point[], t: number): number {
  if (!path.length) return 0;
  if (t <= path[0]!.t) return path[0]!.v;
  for (let i = 1; i < path.length; i++) if (t <= path[i]!.t) return lerpAt(path[i - 1]!, path[i]!, t);
  return path[path.length - 1]!.v;
}

const copyPoints = (p: readonly Point[]) => p.map((q) => ({ t: q.t, v: q.v }));

export const MIN_MS = 10;

export function moveTo(m: Move, startMs: number): Move {
  return { ...m, startMs: Math.max(0, startMs) };
}

/** Changes how long it takes. An instant move given a length ramps from where it was. */
export function resize(m: Move, durationMs: number): Move {
  const d = Math.max(0, durationMs);
  if (d === 0) return { ...m, durationMs: 0 };
  if (m.durationMs === 0) {
    const ramp = [
      { t: 0, v: m.from },
      { t: 1, v: m.to },
    ];
    return { ...m, durationMs: d, curve: ramp, raw: copyPoints(ramp) };
  }
  return { ...m, durationMs: Math.max(MIN_MS, d) };
}

/** Drags the left edge: the right one stays. */
export function resizeFromStart(m: Move, startMs: number): Move {
  const end = m.startMs + m.durationMs;
  const s = Math.max(0, Math.min(startMs, end - MIN_MS));
  return resize({ ...m, startMs: s }, end - s);
}

/** Re-aims where it starts and ends, skewing the path between so the feel stays. */
export function retarget(m: Move, from: number, to: number): Move {
  const df = clamp01(from) - m.from;
  const dt = clamp01(to) - m.to;
  const path = playingPath(m).map((p) => ({ t: p.t, v: clamp01(p.v + df * (1 - p.t) + dt * p.t) }));
  if (path.length === 1) path[0] = { t: path[0]!.t, v: clamp01(to) };
  return { ...m, from: clamp01(from), to: clamp01(to), curve: path };
}

/** A held switch's value (a loop length). */
export function holdAt(m: Move, value: number): Move {
  const v = clamp01(value);
  return { ...m, to: v, curve: [{ t: 0, v }], raw: [{ t: 0, v }] };
}

export function reverse(m: Move): Move {
  const path = playingPath(m);
  const back = [...path].reverse().map((p) => ({ t: 1 - p.t, v: p.v }));
  // Ends on what it started from.
  if (back.length && m.durationMs > 0) {
    if (back[0]!.t > 0) back.unshift({ t: 0, v: back[0]!.v });
    const last = back[back.length - 1]!;
    if (Math.abs(last.v - m.from) > 1e-9) back.push({ t: 1, v: m.from });
  }
  return { ...m, from: m.to, to: m.from, curve: back };
}

/** Rounds the hand's wobble off: a moving average that keeps both ends. */
export function smooth(m: Move): Move {
  if (m.durationMs <= 0) return m;
  const path = playingPath(m);
  const n = Math.max(8, Math.min(200, Math.round(m.durationMs / 20)));
  const at = Array.from({ length: n + 1 }, (_, i) => valueAt(path, i / n));
  at[0] = path[0]!.v;
  const w = Math.max(2, Math.round(n / 8));
  const curve = at.map((v, i) => {
    const r = Math.min(w, i, n - i);
    let s = 0;
    for (let k = i - r; k <= i + r; k++) s += at[k]!;
    return { t: i / n, v: r ? s / (2 * r + 1) : v };
  });
  return { ...m, curve };
}

/** Back to what the hand did (length and place stay). */
export function restore(m: Move): Move {
  if (!m.raw.length) return m;
  const last = m.raw[m.raw.length - 1]!.v;
  return { ...m, curve: copyPoints(m.raw), to: last };
}

let counter = 0;
export function newId(prefix = "m"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}-${counter}`;
}

export function copyMove(m: Move, startMs: number): Move {
  return { ...m, id: newId(), startMs: Math.max(0, startMs), curve: copyPoints(m.curve), raw: copyPoints(m.raw) };
}

// ---------- the performance's own beats ----------

export function beatAt(tempo: readonly TempoPoint[], ms: number): number {
  let p: TempoPoint = tempo[0] ?? { ms: 0, beat: 0, bpm: 120 };
  for (const q of tempo) {
    if (q.ms > ms) break;
    p = q;
  }
  return p.beat + ((ms - p.ms) / 60000) * p.bpm;
}

/** 1-based bar number. */
export const barAt = (tempo: readonly TempoPoint[], ms: number): number => Math.floor(beatAt(tempo, ms) / 4 + 1e-6) + 1;

export function msAtBeat(tempo: readonly TempoPoint[], beat: number): number {
  let p: TempoPoint = tempo[0] ?? { ms: 0, beat: 0, bpm: 120 };
  for (const q of tempo) {
    if (q.beat > beat + 1e-9) break;
    p = q;
  }
  return p.bpm > 0 ? p.ms + ((beat - p.beat) / p.bpm) * 60000 : p.ms;
}

export type Snap = "off" | "beat" | "bar";

export function snapMs(tempo: readonly TempoPoint[], ms: number, snap: Snap): number {
  if (snap === "off") return ms;
  const q = snap === "bar" ? 4 : 1;
  return Math.max(0, msAtBeat(tempo, Math.round(beatAt(tempo, ms) / q) * q));
}

// ---------- time: shorten the move, or cut it out ----------

/** The gesture gets faster; nothing else moves. */
export const shorten = (m: Move, factor = 0.5): Move => resize(m, m.durationMs * factor);

export interface ShortenAndCut {
  move: Move;
  cut: { id: string; startMs: number; endMs: number };
}

/** The gesture gets faster and the music it no longer needs is taken out. */
export function cutTime(m: Move, factor = 0.5): ShortenAndCut {
  const move = shorten(m, factor);
  return { move, cut: { id: newId("cut"), startMs: move.startMs + move.durationMs, endMs: m.startMs + m.durationMs } };
}

/** How much earlier a moment plays once the cuts are gone. */
export function removedBefore(cuts: ReadonlyArray<{ startMs: number; endMs: number }>, ms: number): number {
  const merged: Array<[number, number]> = [];
  for (const c of [...cuts].sort((a, b) => a.startMs - b.startMs)) {
    const last = merged[merged.length - 1];
    if (last && c.startMs <= last[1]) last[1] = Math.max(last[1], c.endMs);
    else merged.push([c.startMs, c.endMs]);
  }
  return merged.reduce((s, [a, b]) => s + Math.max(0, Math.min(ms, b) - a), 0);
}
