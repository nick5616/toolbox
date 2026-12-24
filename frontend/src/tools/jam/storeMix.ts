/** The many-song mixer's plain parts: colours, where a stem is in its song, and whether it is sounding. */

const INKS = ["#e8564a", "#3b8fe0", "#38a86b", "#d99a1e", "#9b6adf", "#e2679f", "#1fa9a0", "#c9702c", "#6f79e8", "#8aa52a", "#d0506f", "#4a9fc4", "#b56ac2", "#59a147", "#c4872f", "#8275d6"];

/** A song's colour: the same every time, and not one already on stage while there are others. */
export function colorOf(name: string, taken: readonly string[] = []): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  for (let i = 0; i < INKS.length; i++) {
    const c = INKS[(h + i) % INKS.length]!;
    if (!taken.includes(c)) return c;
  }
  return INKS[h % INKS.length]!;
}

export const mod = (v: number, n: number): number => (n > 0 ? ((v % n) + n) % n : v);

/** How long a channel's loop lasts on the session's clock (rate as storePlan.rateOf). */
export function loopOf(c: { bpm: number; firstMs: number; durationMs: number }, rate: number): number {
  const dur = c.durationMs / 1000;
  const inSec = c.bpm > 0 && c.firstMs / 1000 < dur ? c.firstMs / 1000 : 0;
  let len = Math.max(0, dur - inSec);
  if (c.bpm > 0) {
    const bar = 240 / c.bpm;
    const bars = Math.floor(len / bar + 0.03);
    if (bars >= 1) len = Math.min(len, bars * bar);
  }
  return len / rate;
}

/** Is it sounding in this bar of its own song? From the loudness listening found. */
export function soundingAt(energy: readonly number[] | undefined, bar: number): number {
  if (!energy?.length) return 1;
  return Math.max(0, Math.min(1, (energy[Math.max(0, Math.min(energy.length - 1, bar))] ?? 1) * 4));
}
