/** Everything that can be done to a section, wherever it is right-clicked. */
import { arrangeSection, openNext, useNext } from "../next";
import { OverprintService } from "@/lib/api";
import { toast } from "@/components";
import { toAppError } from "@/lib/errors";
import { normalize, type Print, type Section } from "../model";
import type { Session } from "../session";
import type { Item } from "./bedState";

/** The same players, other bits of their songs: every lane that plays here, as one step. */
export async function otherBits(session: Session, print: Print, sec: Section): Promise<void> {
  const here = [...new Set(print.blocks.filter((b) => b.bar < sec.bar + sec.bars && b.bar + b.bars > sec.bar).map((b) => b.source))];
  const start = session.doc;
  try {
    let doc: unknown = start;
    let changed = 0;
    for (const source of here) {
      const got = await OverprintService.Lane(doc as never, print.id, { source, from: sec.bar, bars: sec.bars, how: "shuffle", seed: 1 + Math.floor(Math.random() * 1e9) });
      doc = got.doc;
      changed += got.touched?.length ? 1 : 0;
    }
    if (session.doc !== start) return; // she moved on
    if (!changed) return void toast({ title: "There is nothing else of theirs to play here", tone: "warn" });
    session.commit(normalize(doc as never));
    void session.hearFrom(Math.floor(sec.bar));
  } catch (e) {
    toast({ title: `Couldn't change that section: ${toAppError(e).message}`, tone: "danger" });
  }
}

export function sectionItems(session: Session, print: Print, sec: Section, playFrom: (bar: number) => void): Item[] {
  const sections = [...print.sections].sort((a, b) => a.bar - b.bar);
  const i = sections.findIndex((x) => x.id === sec.id);
  return [
    { label: "Play from here", run: () => playFrom(sec.bar) },
    { label: "Rearrange this section", run: () => void session.rearrangeSection(sec.id).then((got) => got && session.hearFrom(Math.floor(sec.bar))) },
    { label: "Something else (same players, other bits)", run: () => void otherBits(session, print, sec) },
    { label: "Continue this section", run: () => openNext(session, sec.id, true) },
    { label: "New section after this", run: () => openNext(session, sec.id) },
    { label: "Smooth it into the next", disabled: i === sections.length - 1, sub: [{ label: "Add 8 bars between them", run: () => void session.blend(sec.id, false, 8) }, { label: "Inside its last bars", disabled: sec.bars < 2, run: () => void session.blend(sec.id, true, Math.min(8, Math.floor(sec.bars / 2))) }] },
    { label: "Duplicate", run: () => void arrangeSection(session, sec.id, "duplicate") },
    { label: "Move earlier", disabled: i <= 0, run: () => void arrangeSection(session, sec.id, "earlier") },
    { label: "Move later", disabled: i === sections.length - 1, run: () => void arrangeSection(session, sec.id, "later") },
    { label: "Rename", run: () => useNext.setState({ renaming: sec.id }) },
    { label: "Delete", disabled: sections.length < 2, run: () => void arrangeSection(session, sec.id, "delete") },
  ];
}
