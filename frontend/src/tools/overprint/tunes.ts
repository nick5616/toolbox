/** One section's own key and tempo. */
import type { Tune } from "@bindings/modules/overprint/models";
import type { Print } from "./model";

const plain = (section: string): Tune => ({ section, bpm: 0, glide: false, host: "", key: "", match: "", ease: 0 });
const says = (t: Tune) => !!(t.bpm || t.glide || t.host || t.key || t.match || t.ease);

/** How long the tempo takes to lean into a section when nobody said: up to four bars, never over half of the one before. */
export const leanInto = (before: { bars: number } | undefined) => (before ? Math.max(1, Math.min(4, Math.floor(before.bars / 2))) : 0);

/**
 * The print's tunes with one section's changed; saying nothing gives it back to
 * the print. A tempo that moves leans over by itself on both sides, unless it
 * has been told how.
 */
export function withTune(print: Pick<Print, "bpm" | "sections" | "tunes">, section: string, change: Partial<Tune>): Tune[] {
  const by = new Map(print.tunes.map((t) => [t.section, t]));
  by.set(section, { ...(by.get(section) ?? plain(section)), ...change });
  if (change.bpm !== undefined) {
    const secs = [...print.sections].sort((a, b) => a.bar - b.bar);
    const bpm = (id: string | undefined) => (id && by.get(id)?.bpm) || print.bpm;
    const at = secs.findIndex((x) => x.id === section);
    for (const i of [at, at + 1]) {
      const [a, z] = [secs[i - 1], secs[i]];
      if (!a || !z) continue;
      const t = by.get(z.id) ?? plain(z.id);
      const moves = Math.abs(bpm(a.id) - bpm(z.id)) > 0.01;
      if (moves && !t.ease) by.set(z.id, { ...t, ease: leanInto(a) });
      else if (!moves && t.ease) by.set(z.id, { ...t, ease: 0 });
    }
  }
  return [...by.values()].filter(says);
}
