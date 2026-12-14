/**
 * Which node labels to show over the canvas, and where. A few, never a wall
 * of text: the selection, the hover, a traced path, search matches, the
 * selection's neighbours and, when zoomed in, the biggest hubs in view.
 */
import type { AtlasModel } from "./model";

export type LabelTone = "selected" | "hover" | "path" | "match" | "near" | "hub";

export interface LabelItem {
  i: number;
  x: number;
  y: number;
  text: string;
  tone: LabelTone;
}

export interface LabelInput {
  model: AtlasModel;
  project(i: number): [number, number];
  width: number;
  height: number;
  selected: number;
  hover: number;
  marks: readonly number[];
  path: readonly number[];
  zoom: number;
  /** Cap (default 36). */
  max?: number;
}

const CHAR_PX = 6.4;
const MAX_TEXT = 28;
const LINE_H = 15;

function clipText(s: string): string {
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s;
}

export function pickLabels(o: LabelInput): LabelItem[] {
  const { model: m } = o;
  const max = o.max ?? 36;
  const out: LabelItem[] = [];
  const taken = new Set<number>();
  const boxes: [number, number, number, number][] = [];
  const inView = (x: number, y: number) => x >= -20 && x <= o.width + 20 && y >= -10 && y <= o.height + 10;
  const add = (i: number, tone: LabelTone, force = false): void => {
    if (i < 0 || i >= m.n || taken.has(i) || out.length >= max) return;
    const [x, y] = o.project(i);
    if (!inView(x, y)) return;
    const text = clipText(m.labels[i]!);
    const w = text.length * CHAR_PX + 8;
    const box: [number, number, number, number] = [x + 8, y - LINE_H / 2, x + 8 + w, y + LINE_H / 2];
    if (!force && boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return;
    boxes.push(box);
    taken.add(i);
    out.push({ i, x, y, text, tone });
  };

  add(o.selected, "selected", true);
  add(o.hover, "hover", true);
  for (const i of o.path) add(i, "path");
  for (const i of o.marks.slice(0, 12)) add(i, "match");
  if (o.selected >= 0 && o.selected < m.n) {
    const near: number[] = [];
    for (let k = m.adjStart[o.selected]!; k < m.adjStart[o.selected + 1]!; k++) near.push(m.adj[k]!);
    near.sort((a, b) => m.deg[b]! - m.deg[a]! || a - b);
    for (const i of near.slice(0, 14)) add(i, "near");
  }
  if (o.zoom >= 0.7 && o.selected < 0) {
    // The biggest hubs that are on screen.
    const hubs: number[] = [];
    for (let i = 0; i < m.n; i++) {
      if (m.deg[i]! < 3) continue;
      const [x, y] = o.project(i);
      if (inView(x, y)) hubs.push(i);
    }
    hubs.sort((a, b) => m.deg[b]! - m.deg[a]! || a - b);
    for (const i of hubs.slice(0, 40)) add(i, "hub");
  }
  return out;
}
