/** A drag on the bed, and the print as it leaves it: what you see while dragging is what you get. */
import type { Block as Data, Print } from "../model";
import * as E from "../edit";
import type { Grab, Lines } from "./bedState";

export interface Gesture {
  kind: Grab | "sweep";
  block?: Data;
  ids: string[];
  source: string;
  x: number;
  y: number;
  x2: number;
  y2: number;
  /** Where in the print the press was, in bars. */
  bar: number;
  moved: boolean;
  copy: boolean;
  add: boolean;
  free: boolean;
  stem: string;
}

export const near = (v: number, list: number[], within: number): number => list.reduce((best, x) => (Math.abs(x - v) < within && Math.abs(x - v) < Math.abs(best - v) ? x : best), Infinity);

/** The print as a drag leaves it. */
export function dragged(base: Print, g: Gesture, px: number, snap: E.Snap, lines: (source: string) => Lines, lengthOf: E.LengthOf): Print {
  const b = g.block;
  if (!b || !g.moved) return base;
  let n = 0;
  const uid = () => `${g.stem}-${n++}`;
  const d = (g.x2 - g.x) / px;
  const how: E.Snap = g.free ? "off" : snap;
  const lead = E.leadOf(b, lines(b.source));
  switch (g.kind) {
    case "move": {
      const by = E.snapBar(b.bar + d, how, lead) - b.bar;
      if (!g.copy) return E.moveBlocks(base, g.ids, by, uid, lengthOf);
      if (Math.abs(by) < E.EPS) return base;
      return E.copyBlocks(base, base.blocks.filter((x) => g.ids.includes(x.id)), by, uid, lengthOf).print;
    }
    case "slip": {
      // the block stays; the sound slides, a first word landing on the beat
      const by = how === "words" && lead > 0 ? E.snapBar(b.bar + lead + d, "beat") - b.bar - lead : E.snapBar(d, how === "words" ? "quarter" : how);
      return E.slip(base, g.ids, by);
    }
    case "trimL":
    case "trimR": {
      const edge = (g.kind === "trimL" ? b.bar : b.bar + b.bars) + d;
      // an edge catches where a line starts or ends
      const marks = how === "off" || b.loop ? [] : lines(b.source).flatMap(([a, z]) => [a, z]).map((w) => b.bar + (w - b.offset) / (b.speed || 1));
      const word = near(edge, marks, 6 / px);
      const to = word < Infinity ? word : E.snapBar(edge, how === "words" ? "beat" : how);
      return g.kind === "trimL" ? E.trimStart(base, b.id, to, uid, lengthOf) : E.trimEnd(base, b.id, to, uid, lengthOf);
    }
    case "fadeIn":
    case "fadeOut": {
      const v = Math.min(b.bars, Math.max(0, b[g.kind] + (g.kind === "fadeIn" ? d : -d)));
      return E.patch(base, [b.id], { [g.kind]: v < 1 / 32 ? 0 : v });
    }
    default:
      return base;
  }
}

