/** Keys and how far to move a song so that it sits with another (as modules/overprint keys.go has it). */
import { PITCH, NAMES } from "./pitch";

/** A key as its relative major's pitch class: C major and A minor have the same notes. */
export function tonicOf(key: string): number | null {
  const [note = "", mode = ""] = key.split(" ");
  const p = PITCH[note];
  return p === undefined || !mode ? null : (p + (mode.startsWith("min") ? 3 : 0)) % 12;
}

/** The nearest shift that puts `key` in the host's key, -6..5. */
export function matched(host: string, key: string): number {
  const want = tonicOf(host);
  const have = tonicOf(key);
  return want === null || have === null ? 0 : ((want - have + 18) % 12) - 6;
}

/** The shift of at most three semitones that sits best on the host's key. */
export function sitsBest(host: string, key: string): number {
  const want = tonicOf(host);
  const have = tonicOf(key);
  if (want === null || have === null) return 0;
  let best = 0;
  let low = 99;
  for (let s = -3; s <= 3; s++) {
    // how far apart on the circle of fifths
    const f = ((((have + s - want + 24) % 12) * 7) % 12);
    const c = Math.min(f, 12 - f) + 0.2 * Math.abs(s);
    if (c < low) [best, low] = [s, c];
  }
  return best;
}

/** The semitones a track is really moved: drums stay unless told otherwise. */
export function movedBy(role: string, tune: { key?: string; semitones?: number } | undefined, song: number): number {
  if (tune?.key === "own") return 0;
  if (tune?.key === "hand") return tune.semitones ?? 0;
  return role === "drums" ? 0 : song;
}

export const shiftKey = (key: string, by: number): string => {
  const [note = "", ...mode] = key.split(" ");
  const p = PITCH[note];
  return p === undefined ? key : [NAMES[(((p + Math.round(by)) % 12) + 12) % 12], ...mode].join(" ");
};

export const signed = (v: number): string => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : "0");

/** Every key, major then minor, as the engine spells them. */
export const KEYS: readonly string[] = ["major", "minor"].flatMap((mode) => Array.from({ length: 12 }, (_, i) => shiftKey(`C ${mode}`, i)));
