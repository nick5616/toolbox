/** Finding where neighbours don't belong together, hearing ways across, and filling plots. */
import { toast } from "@/components";
import { HorizonService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import type { Join, Way, Want } from "@bindings/modules/horizon/crossings/models";
import { activePath, blocksOf, gathering, newBlock, normBlock, setBlocks, songBars, trialDoc, withSong, type Block, type Doc } from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";

export type { Join, Way, Want };

const wayBlocks = (w: Way): Block[] => (w.blocks ?? []).map(normBlock);

/** Looks again at every join of the song. Quiet: a failure is only a missing hint. */
export async function findJoins(): Promise<void> {
  const d = useHorizon.getState().doc;
  if (gathering(d) || !blocksOf(d).length) {
    if (useHorizon.getState().joins.length) useHorizon.getState().set({ joins: [] });
    return;
  }
  const joins = (await HorizonService.Crossings(d, -1).catch(() => null)) ?? [];
  if (useHorizon.getState().doc === d) useHorizon.getState().set({ joins });
}

/** "Cross here": asks about one bar, however smooth it is. */
export async function crossAt(session: Session, bar: number): Promise<void> {
  const st = useHorizon.getState();
  const d = st.doc;
  if (gathering(d)) return;
  const at = Math.max(4, Math.min(songBars(d) - 4, Math.round(bar / 4) * 4));
  try {
    const got = (await HorizonService.Crossings(d, at)) ?? [];
    const join = got[0];
    if (!join) return;
    session.unhear();
    useHorizon.getState().set({ joins: [...useHorizon.getState().joins.filter((j) => j.bar !== join.bar), join].sort((a, b) => a.bar - b.bar), crossingAt: join.bar, sel: null, forking: null });
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "warn" });
  }
}

export function hearWay(session: Session, join: Join, way: Way): void {
  const d = useHorizon.getState().doc;
  session.hear(trialDoc(d, wayBlocks(way), songBars(d)), join.bar - 4, Math.min(songBars(d), join.bar + 4));
}

export function takeWay(session: Session, join: Join, way: Way): void {
  const st = useHorizon.getState();
  st.edit((d) => withSong(d, wayBlocks(way), songBars(d), "cross", way.line));
  const hearing = session.hearing;
  session.unhear(true);
  useHorizon.getState().set({ crossingAt: null, joins: useHorizon.getState().joins.filter((j) => j.bar !== join.bar) });
  knock(0.7);
  if (!hearing) session.walk(Math.max(0, join.bar - 4));
}

/**
 * A sound grows in an empty place: it comes up from its strongest notes to the
 * whole of itself. A set's plots for one track all take the same sound.
 */
export function fillPlot(d: Doc, plotId: string, partId: string, wholeSong: boolean): Doc {
  const plot = d.plots.find((p) => p.id === plotId);
  const part = d.parts.find((p) => p.id === partId);
  if (!plot || !part) return d;
  const track = /^als-\d+-/.exec(plot.id)?.[0];
  const same = track ? d.plots.filter((p) => p.id.startsWith(track)) : [plot];
  const added = same.map((p) => {
    const b = newBlock(part.id, p.bar, p.bars, part.bars > 0);
    if (wholeSong && track) {
      b.offset = p.bar;
      b.loop = false;
    } else if (!track) {
      b.fadeIn = Math.min(1, p.bars / 4);
      b.fadeOut = Math.min(1, p.bars / 4);
      if (!part.leaveAs && part.bars > 0)
        b.bloom = [
          { at: 0, v: 1 },
          { at: Math.min(b.bars, 3), v: 3 },
        ];
    }
    return b;
  });
  const gone = new Set(same.map((p) => p.id));
  return { ...setBlocks(d, [...activePath(d).blocks, ...added]), plots: d.plots.filter((p) => !gone.has(p.id)) };
}

/** A join with nothing that fits becomes a plot of the piece. */
export function keepPlot(join: Join): string {
  const want = join.empty;
  if (!want) return "";
  const id = `cross-${join.bar}`;
  useHorizon.getState().edit((d) => (d.plots.some((p) => p.id === id) ? d : { ...d, plots: [...d.plots, { id, bar: want.bar, bars: want.bars, key: want.key, role: want.role, note: want.note, filledBy: "" }] }));
  return id;
}
