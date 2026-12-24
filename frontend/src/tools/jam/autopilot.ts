/**
 * Keep it going: what it chooses and when it moves. Pure, so it is tested
 * without a sound (storeAutopilot.ts has the hands).
 */
import { tonicOf } from "@/lib/keys";

export type Turn = "short" | "medium" | "long";
/** How long a song stays, in bars. */
export const TURN_BARS: Record<Turn, number> = { short: 16, medium: 32, long: 64 };

export interface Candidate {
  /** The song's name: how the night remembers it. */
  id: string;
  name: string;
  paths: string[];
  /** 0 = not listened to yet. */
  bpm: number;
  /** "" = unknown. */
  key: string;
}

export interface Now {
  bpm: number;
  key: string;
}

/** Octaves apart once half and double time are counted as the same, 0..0.5. */
export function tempoApart(a: number, b: number): number {
  const d = Math.log2(a / b);
  return Math.abs(d - Math.round(d));
}

/** Steps around the circle of fifths between two keys, 0..6 (null = unknown). */
export function keysApart(a: string, b: string): number | null {
  const x = tonicOf(a);
  const y = tonicOf(b);
  if (x === null || y === null) return null;
  const f = ((x - y + 12) * 7) % 12;
  return Math.min(f, 12 - f);
}

/** A number 0..1 from the night's seed and a song: the same night, the same order. */
export function chance(seed: number, id: string): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** How badly a song fits (less is better): tempo matters most, then key, then luck. */
export function misfit(c: Candidate, now: Now, seed: number): number {
  // not known counts as a middling fit, a little worse than one that is known to be close
  const tempo = c.bpm > 0 && now.bpm > 0 ? tempoApart(c.bpm, now.bpm) * 8 : 1.4;
  const keys = keysApart(c.key, now.key);
  return tempo + (keys === null ? 0.9 : keys * 0.3) + chance(seed, c.id) * 0.8;
}

/** Songs played this long ago or less aren't chosen again while others wait. */
const REMEMBERED = 40;

/**
 * The next song from her own list of songs: never one played recently; with too
 * few for that, the one heard longest ago. `history` is oldest first.
 */
export function pick(songs: readonly Candidate[], now: Now, history: readonly string[], seed: number): Candidate | null {
  if (!songs.length) return null;
  const heard = (id: string) => history.lastIndexOf(id);
  const recent = new Set([...new Set([...history].reverse())].slice(0, Math.min(REMEMBERED, Math.floor(songs.length * 0.75))));
  const open = songs.filter((c) => !recent.has(c.id));
  if (!open.length) return [...songs].sort((a, b) => heard(a.id) - heard(b.id))[0]!;
  // a song never heard tonight goes before one heard long ago
  const score = (c: Candidate) => misfit(c, now, seed) + (heard(c.id) >= 0 ? 0.6 : 0);
  return open.reduce((best, c) => (score(c) < score(best) ? c : best));
}

export interface When {
  /** The bar (the session's) the leading song's turn began at. */
  start: number;
  /** The bar now playing. */
  now: number;
  /** How long it is to stay, bars. */
  stay: number;
  /** How long the next song takes to come in, bars. */
  fade: number;
  /** Where the leading song is in itself now, whole bars, and how long it is (0 = unknown). */
  local: number;
  loop: number;
  /** Bars of the song where a part starts. */
  sections: readonly number[];
}

/** Bars needed to get the next song on stage before it is due. */
export const LEAD = 2;
/** How far from the turn's length a part may start and still be the place. */
const NEAR = 4;

/**
 * The bar to start bringing the next song in: about when the turn is up, on an
 * 8-bar line of the song (where a part starts, if one is near), and early enough
 * that a short song is handed over before it goes round again.
 */
export function moveAt(w: When): number {
  const soonest = w.now + LEAD;
  const localAt = (bar: number) => {
    const l = w.local + (bar - w.now);
    return w.loop > 0 ? ((l % w.loop) + w.loop) % w.loop : l;
  };
  // what was left of the song when its turn began
  const left = w.loop > 0 ? w.loop - localAt(w.start) - w.fade : w.stay;
  const due = w.start + Math.min(w.stay, Math.max(8, left));
  const from = Math.max(due, soonest);
  const near: number[] = [];
  for (let b = Math.max(soonest, due - NEAR); b <= due + NEAR; b++) if (w.sections.includes(localAt(b))) near.push(b);
  if (near.length) return near.reduce((a, b) => (Math.abs(b - due) < Math.abs(a - due) ? b : a));
  for (let b = from; b < from + 8; b++) if (localAt(b) % 8 === 0) return b;
  return from;
}
