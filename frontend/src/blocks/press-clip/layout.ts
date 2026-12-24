/** Where things go in each shape of frame, and how a sung line is set. Pure. */
import type { ClipFormat, ClipSpec } from "./types";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  format: ClipFormat;
  /** The printed window; the paper margins are around it. */
  art: Box;
  /** The figure's centre, and the pixels one sheet width takes. */
  cx: number;
  cy: number;
  unit: number;
  /** Where the sung words are set, and the biggest a word may be. */
  words: Box;
  most: number;
  header: Box;
  footer: Box;
}

export const formatOf = (spec: Pick<ClipSpec, "width" | "height">): ClipFormat => (spec.height > spec.width * 1.3 ? "tall" : spec.width > spec.height * 1.3 ? "wide" : "square");

/** Composed for each shape; phones cover the top and bottom of a tall one, so words stay clear of both. */
export function layoutOf(spec: Pick<ClipSpec, "width" | "height">): Layout {
  const format = formatOf(spec);
  const s = Math.min(spec.width, spec.height) / 1080;
  const box = (x: number, y: number, w: number, h: number): Box => ({ x: x * s, y: y * s, w: w * s, h: h * s });
  if (format === "tall")
    return { format, art: box(40, 300, 1000, 1466), cx: 540 * s, cy: 890 * s, unit: 1270 * s, words: box(90, 900, 900, 600), most: 250 * s, header: box(48, 92, 984, 190), footer: box(48, 1792, 984, 90) };
  if (format === "square")
    return { format, art: box(36, 176, 1008, 816), cx: 540 * s, cy: 584 * s, unit: 900 * s, words: box(80, 480, 920, 470), most: 190 * s, header: box(40, 36, 1000, 124), footer: box(40, 1008, 1000, 48) };
  return { format, art: box(36, 160, 1848, 830), cx: 1360 * s, cy: 575 * s, unit: 930 * s, words: box(86, 250, 900, 680), most: 230 * s, header: box(40, 30, 1840, 112), footer: box(40, 1008, 1840, 48) };
}

export interface SetWord {
  /** Index in the line. */
  i: number;
  text: string;
  x: number;
  w: number;
}

export interface Row {
  words: SetWord[];
  /** Top of the row, its type size and its width. */
  y: number;
  size: number;
  w: number;
}

/** Words to a row: as many as fit about `chars` letters. */
export function breakRows(words: readonly string[], chars: number): number[][] {
  const rows: number[][] = [];
  let row: number[] = [];
  let n = 0;
  words.forEach((w, i) => {
    if (row.length && n + 1 + w.length > chars) {
      rows.push(row);
      row = [];
      n = 0;
    }
    n += (row.length ? 1 : 0) + w.length;
    row.push(i);
  });
  if (row.length) rows.push(row);
  return rows;
}

/**
 * Wood type: every row justified to its own size, short rows huge, the block
 * never taller than the box. `measure` is a text's width at size 1.
 */
export function setLine(words: readonly string[], box: Box, most: number, measure: (text: string) => number): Row[] {
  const total = words.join(" ").length;
  let chars = Math.max(7, Math.min(13, Math.ceil(total / 3)));
  for (;;) {
    const rows = breakRows(words, chars);
    // a wider space than the type's own: the inked bed of the sung word must not close it
    const space = measure(" ") * GAP;
    const across = (r: number[]) => r.reduce((a, i) => a + measure(words[i]!), space * (r.length - 1));
    let sized = rows.map((r) => Math.min(most, box.w / Math.max(0.01, across(r))));
    const tall = sized.reduce((a, s) => a + s * LEADING, 0);
    // another try with longer rows before shrinking everything
    if (tall > box.h && rows.length > 1 && chars < total) {
      chars += 2;
      continue;
    }
    if (tall > box.h) sized = sized.map((s) => (s * box.h) / tall);
    let y = box.y + (box.h - sized.reduce((a, s) => a + s * LEADING, 0)) / 2;
    return rows.map((r, k) => {
      const size = sized[k]!;
      let x = 0;
      const set = r.map((i) => {
        const w = measure(words[i]!) * size;
        const word = { i, text: words[i]!, x, w };
        x += w + space * size;
        return word;
      });
      const w = x - space * size;
      const row = { words: set, y, size, w };
      y += size * LEADING;
      return row;
    });
  }
}

export const LEADING = 1.08;
const GAP = 1.45;
