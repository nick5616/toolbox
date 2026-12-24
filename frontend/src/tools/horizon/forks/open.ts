/** Asking for a split, hearing a branch and walking into it. */
import { toast } from "@/components";
import { HorizonService } from "@/lib/api";
import { blocksOf, gathering, songBars, trialDoc, type Block, type Doc, standAlone } from "../model";
import { knock } from "../preview";
import type { Session } from "../session";
import { useHorizon } from "../store";
import { endings, forks, type Branch } from "./source";

export const phraseAt = (bar: number): number => Math.floor(bar / 4 + 1e-6) * 4;

/** Where a split would be asked: a chosen place inside the song, else its end. */
export function splitBar(d: Doc, at: number | null): number {
  const end = songBars(d);
  if (at === null || at >= end - 2) return end;
  return Math.max(4, phraseAt(at));
}

export function openForks(session: Session, at: number | null, kind: "forks" | "endings" = "forks", seed?: number): void {
  const st = useHorizon.getState();
  const d = st.doc;
  if (gathering(d) || !blocksOf(d).length) {
    toast({ title: gathering(d) ? "Draw a horizon first: a path can only split once there is one" : "A sketch has no paths to split yet. Drop some sounds on it first.", tone: "warn" });
    return;
  }
  session.unhear();
  const atBar = splitBar(d, at);
  const next = seed ?? d.seed + 1;
  st.set({ forking: { atBar, kind, seed: next, branches: null }, sel: null, crossingAt: null, ghostsOpen: false, blueprint: false, redraw: false });
  void (kind === "forks" ? forks : endings)(d, atBar, next).then(
    (branches) => {
      const now = useHorizon.getState().forking;
      if (!now || now.seed !== next || now.atBar !== atBar) return;
      if (!branches.length) {
        useHorizon.getState().set({ forking: null, notes: ["No way onwards from there with these sounds."] });
        return;
      }
      // the planner splits on a line where no word is cut, which may not be where you asked
      useHorizon.getState().set({ forking: { ...now, atBar: (branches[0] as Branch).path.atBar, branches } });
    },
    (e: unknown) => {
      useHorizon.getState().set({ forking: null, problem: e instanceof Error ? e.message : String(e) });
    },
  );
}

export function closeForks(session: Session): void {
  session.unhear();
  useHorizon.getState().set({ forking: null });
}

/** The whole song as it would be down a branch. */
export function branchSong(d: Doc, b: Branch): Block[] {
  const before = blocksOf(d)
    .filter((x) => x.bar < b.path.atBar)
    .map((x) => ({ ...x, bars: Math.min(x.bars, b.path.atBar - x.bar) }));
  return [...before, ...b.path.blocks];
}

export function hearBranch(session: Session, b: Branch): void {
  const d = useHorizon.getState().doc;
  session.hear(trialDoc(d, [...b.context, ...b.path.blocks], b.path.bars), b.from, b.path.bars);
}

const WALKED: Record<string, string> = {
  stay: "You stayed. The other two wait in the trails, in case.",
  turn: "You turned. The other two wait in the trails, in case.",
  leap: "You leapt. The other two wait in the trails, looking worried.",
  ending: "That's how it ends. The other endings wait in the trails.",
};

/** It becomes the song; the other two stay as trails. One undo takes it back. */
export function walk(session: Session, chosen: Branch): void {
  const st = useHorizon.getState();
  const forking = st.forking;
  if (!forking?.branches) return;
  const kept = forking.branches.map((b) => b.path);
  st.edit((d) => {
    const all = { ...d, seed: forking.seed, paths: [...d.paths, ...kept], activeId: chosen.path.id };
    return { ...all, paths: all.paths.map((p) => standAlone(all, p.id)) };
  });
  const hearing = session.hearing;
  session.unhear(true);
  st.set({ moment: WALKED[chosen.path.kind] ?? "", forking: null, grewAt: performance.now(), grewFrom: chosen.path.atBar, view: { from: -0.5, to: chosen.path.bars + 0.5 } });
  knock(0.9);
  void HorizonService.RecordChoice(chosen.path.kind, st.doc, chosen.path, kept.filter((p) => p.id !== chosen.path.id));
  // already going round the end: it simply carries on into the new part
  if (!hearing && !(useHorizon.getState().playing && session.barNow() >= chosen.from - 4)) session.walk(chosen.from);
}
