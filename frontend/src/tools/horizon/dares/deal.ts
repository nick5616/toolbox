/** Dealing a dare, keeping it, taking it back. */
import { toast } from "@/components";
import { HorizonService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { activePath, blocksOf, gathering, normBlock, songBars, withSong } from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";

/** Cards seen lately, oldest first, so they don't come straight back. */
const recent: string[] = [];
let dealing = false;

export async function dealDare(session: Session): Promise<void> {
  const st = useHorizon.getState;
  if (dealing) return;
  const doc = st().doc;
  if (gathering(doc) || !blocksOf(doc).length) {
    toast({ title: gathering(doc) ? "Dares need a song to ruin. Draw a horizon first." : "Dares need a song to ruin. This one has no sounds in it yet.", tone: "warn" });
    return;
  }
  dealing = true;
  try {
    session.unhear();
    // one card at a time: an undecided one goes back first
    takeBack(true);
    const from = st().doc;
    const card = await HorizonService.DealDare(from, recent);
    if (st().doc !== from) return;
    recent.push(card.id);
    if (recent.length > 16) recent.shift();
    st().edit((d) => {
      const next = withSong(d, (card.blocks ?? []).map(normBlock), card.bars, "dare", card.card);
      return { ...next, dares: [...next.dares.slice(-199), { dare: card.id, atBar: card.listen, path: next.activeId, kept: false }] };
    });
    st().set({ dare: { card, made: st().doc, kept: false }, sel: null, forking: null, crossingAt: null, ghostsOpen: false, view: { from: -0.5, to: songBars(st().doc) + 0.5 } });
    knock(0.6);
    session.walk(card.listen);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "warn" });
  } finally {
    dealing = false;
  }
}

/** Undoes the dare on the table. quiet: don't complain if it can't. */
export function takeBack(quiet = false): void {
  const st = useHorizon.getState();
  const dare = st.dare;
  if (!dare) return;
  if (dare.kept) {
    st.set({ dare: null });
    return;
  }
  if (dare.made === st.doc) {
    void HorizonService.RecordChoice("dare-undone", st.doc, activePath(st.doc), []);
    st.undo();
    knock(0.3);
  } else if (!quiet) {
    toast({ title: "You've built on it since. Ctrl+Z walks all the way back.", tone: "warn" });
  }
  useHorizon.getState().set({ dare: null });
}

export function keepDare(): void {
  const st = useHorizon.getState();
  const dare = st.dare;
  if (!dare || dare.kept) return;
  void HorizonService.KeepDare(dare.card.id);
  st.edit((d) => ({ ...d, dares: d.dares.map((x, i) => (i === d.dares.length - 1 ? { ...x, kept: true } : x)) }));
  const path = activePath(useHorizon.getState().doc);
  void HorizonService.RecordChoice("dare", useHorizon.getState().doc, path, []);
  useHorizon.getState().set({ dare: null });
  knock(1);
}
