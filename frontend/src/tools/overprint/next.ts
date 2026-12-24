/**
 * What's next: the panel's state, and what it asks of the engine. An option is
 * plain data she may change; hearing it lays it on a copy of the sheet, and
 * only "Lay it down" lays it on hers.
 */
import type { Next, NextOption } from "@bindings/modules/overprint/models";
import type { Document } from "@bindings/modules/overprint/models";
import { create } from "zustand";
import { toast } from "@/components";
import { OverprintService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useNextSong } from "./nextSong";
import { clockOf } from "./time";
import { normalize, type Doc, type Print } from "./model";
import { openPrint, type Session } from "./session";

export type { Next, NextOption };

export interface NextState {
  /** Where something is wanted: null while the panel is shut. */
  ask: { section: string; continue: boolean } | null;
  data: Next | null;
  /** The option being heard and changed. */
  option: NextOption | null;
  /** What was last laid down, to say so. */
  laid: string;
  busy: boolean;
  problem: string;
  /** The section whose name is being typed. */
  renaming: string;
}

export const useNext = create<NextState>(() => ({ ask: null, data: null, option: null, laid: "", busy: false, problem: "", renaming: "" }));

const wire = (d: Doc): Document => d as unknown as Document;
const say = (e: unknown, what: string) => toast({ title: `${what}: ${toAppError(e).message}`, description: toAppError(e).hint, tone: "danger" });

/** Opens the panel after a section ("" = after the last one), or to make that section longer. */
export function openNext(session: Session, section = "", grow = false): void {
  session.endPreview();
  useNextSong.setState({ after: null });
  useNext.setState({ ask: { section, continue: grow }, data: null, option: null, laid: "", problem: "" });
}

export function closeNext(session: Session): void {
  session.endPreview();
  useNext.setState({ ask: null, data: null, option: null, laid: "" });
}

let asked = 0;

/** Reads the options for where the panel is, on the print as it is now. */
export async function loadNext(session: Session): Promise<void> {
  const { ask } = useNext.getState();
  const print = openPrint(session.doc);
  if (!ask || !print) return;
  const mine = ++asked;
  // a section that is gone (undone, say) means the end
  const section = print.sections.some((x) => x.id === ask.section) ? ask.section : "";
  try {
    const data = await OverprintService.NextOptions(wire(session.doc), print.id, { section, continue: ask.continue && !!section, seed: 1 });
    if (mine === asked && useNext.getState().ask) useNext.setState({ data, option: null, problem: "" });
  } catch (e) {
    if (mine === asked) useNext.setState({ problem: toAppError(e).message, data: null, option: null });
  }
}

let turn = 0;

/** Plays the chosen option in its place, from two bars before the join. */
export async function hearOption(session: Session, option: NextOption, jump: boolean): Promise<void> {
  useNext.setState({ option, laid: "" });
  const print = openPrint(session.doc);
  if (!print) return;
  if (!option.picks?.length) return session.endPreview();
  const mine = ++turn;
  try {
    const got = await OverprintService.LayNext(wire(session.doc), print.id, option);
    if (mine !== turn || useNext.getState().option !== option) return;
    const made = normalize(got.doc);
    const when = clockOf(made.prints.find((x) => x.id === print.id) ?? print);
    await session.tryOut(made, when.at(Math.max(0, option.at - 2)), when.at(option.at + option.bars), jump);
  } catch (e) {
    say(e, "Couldn't try that");
  }
}

const rearranged = (made: Print) => (p: Print) => ({ ...p, blocks: made.blocks, sections: made.sections, bars: made.bars, shifts: made.shifts, locked: made.locked, bestBar: made.bestBar });

/** Lays the chosen option on the print, one step to undo, and offers what comes after it. */
export async function layDown(session: Session): Promise<void> {
  const { option, busy } = useNext.getState();
  const print = openPrint(session.doc);
  if (!option || !print || busy) return;
  useNext.setState({ busy: true });
  turn++;
  try {
    const got = await OverprintService.LayNext(wire(session.doc), print.id, option);
    const made = normalize(got.doc).prints.find((p) => p.id === print.id);
    if (!made) return;
    session.endPreview();
    const fresh = made.sections.find((x) => !print.sections.some((y) => y.id === x.id));
    useNext.setState({ ask: { section: fresh?.id ?? option.section, continue: false }, laid: got.said, data: null, option: null });
    session.editPrint(rearranged(made));
  } catch (e) {
    say(e, "Couldn't lay it down");
  } finally {
    useNext.setState({ busy: false });
  }
}

export async function arrangeSection(session: Session, section: string, op: "delete" | "duplicate" | "earlier" | "later"): Promise<void> {
  const print = openPrint(session.doc);
  if (!print) return;
  try {
    const got = await OverprintService.ArrangeSection(wire(session.doc), print.id, section, op);
    const made = normalize(got.doc).prints.find((p) => p.id === print.id);
    if (!made) return;
    session.editPrint(rearranged(made));
    toast({ title: got.said, action: { label: "Undo", onClick: () => session.undo() } });
  } catch (e) {
    say(e, "Couldn't do that");
  }
}

export function renameSection(session: Session, section: string, name: string): void {
  const next = name.trim();
  if (next) session.editPrint((p) => (p.sections.some((x) => x.id === section && x.name !== next) ? { ...p, sections: p.sections.map((x) => (x.id === section ? { ...x, name: next } : x)) } : p));
}
