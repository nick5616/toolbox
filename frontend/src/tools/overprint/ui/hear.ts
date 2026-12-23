/** A few seconds of one song's part where a section starts, for the seat lists. */
import { hear as play } from "../hear";
import { barMs, factor, type Doc, type Print } from "../model";
import { seatOf, type Seat } from "../sections";

export function hear(doc: Doc, groupId: string, seat: Seat, bar: number, print: Print): void {
  const g = doc.groups.find((x) => x.id === groupId);
  const t = g?.tracks.find((x) => seatOf(x.role) === seat);
  if (!g || !t) return;
  // what the print plays of it there, else where the section sits in the song
  const used = print.blocks.find((b) => b.source === t.id && b.bar <= bar + 1e-6 && b.bar + b.bars > bar) ?? print.blocks.find((b) => b.source === t.id);
  const own = Math.min((used?.offset ?? bar) / factor(g.grid.bpm, print.bpm), Math.max(0, g.bars - 4));
  void play(`${t.path}@${bar}`, t.path, Math.max(0, (barMs(g.grid, own) + t.offsetMs) / 1000), 6);
}
