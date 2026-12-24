/** What the voices sing, as lines, and where a line falls on a clip or in an option. */
import type { Grid } from "./model";

export interface Word {
  text: string;
  startMs: number;
  endMs: number;
}

/** A sung line: song bars, and its words. */
export interface SungLine {
  from: number;
  to: number;
  text: string;
}

/** A silence this long ends a line. */
const BREATH_MS = 550;
const LONGEST = 10;

/** The bar a moment of the file falls on: barMs the other way round. */
export function msBar(g: Grid, ms: number): number {
  const b = g.barsMs ?? [];
  const length = 240000 / (g.bpm || 120);
  if (g.steady || b.length < 2) return (ms - g.firstMs) / length;
  if (ms <= b[0]!) return (ms - b[0]!) / (b[1]! - b[0]!);
  const last = b.length - 1;
  if (ms >= b[last]!) return last + (ms - b[last]!) / (b[last]! - b[last - 1]!);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (b[mid]! <= ms) lo = mid;
    else hi = mid;
  }
  return lo + (ms - b[lo]!) / (b[hi]! - b[lo]!);
}

/** Words as the lines they are sung in: a breath, a full stop or enough words ends one. */
export function linesOf(words: readonly Word[], grid: Grid, offsetMs = 0): SungLine[] {
  const out: SungLine[] = [];
  let line: Word[] = [];
  const end = () => {
    if (!line.length) return;
    out.push({ from: msBar(grid, line[0]!.startMs - offsetMs), to: msBar(grid, line[line.length - 1]!.endMs - offsetMs), text: line.map((w) => w.text).join(" ") });
    line = [];
  };
  words.forEach((w, i) => {
    line.push(w);
    const next = words[i + 1];
    const gap = next ? next.startMs - w.endMs : Infinity;
    if (gap > BREATH_MS || (gap > 200 && /[.!?,;]$/.test(w.text)) || line.length >= LONGEST) end();
  });
  return out;
}

/** The first line of a stretch, in the song's own bars: one that starts in it, or is mostly in it. "" = nothing is sung. */
export function firstLine(lines: readonly SungLine[], from: number, bars: number): string {
  return lines.find((l) => l.from < from + bars - 0.05 && (l.from >= from - 0.3 || Math.min(l.to, from + bars) - from > (l.to - l.from) / 2))?.text ?? "";
}

