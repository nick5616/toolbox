/** A few seconds of one song's part, straight from its file, outside the press. */
import { barMs, factor, type Doc, type Print } from "../model";
import { seatOf, type Seat } from "../sections";
import { urlFor } from "../session";

let audio: HTMLAudioElement | null = null;
let timer = 0;

export function hear(doc: Doc, groupId: string, seat: Seat, bar: number, print: Print): void {
  const g = doc.groups.find((x) => x.id === groupId);
  const t = g?.tracks.find((x) => seatOf(x.role) === seat);
  if (!g || !t) return;
  audio?.pause();
  window.clearTimeout(timer);
  const own = Math.min(bar / factor(g.grid.bpm, print.bpm), Math.max(0, g.bars - 4));
  void urlFor(t.path).then((url) => {
    audio = new Audio(`${url}#t=${Math.max(0, (barMs(g.grid, own) + t.offsetMs) / 1000).toFixed(2)}`);
    void audio.play().catch(() => {});
    timer = window.setTimeout(() => audio?.pause(), 6000);
  });
}
