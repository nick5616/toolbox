/** Where things are on the drawing: the view in bars, lanes, and what is under the pointer. Pure. */
import { PART_ORDER, partOf, valueAt, GAIN_MAX, GAIN_MIN, DIAL_BLOOM, type Block, type Score, type Source } from "./model";

export interface View {
  from: number;
  to: number;
}

export const MIN_SPAN = 0.5;

export const xOf = (v: View, width: number, bar: number): number => ((bar - v.from) / (v.to - v.from)) * width;
export const barAt = (v: View, width: number, x: number): number => v.from + (x / Math.max(1, width)) * (v.to - v.from);

export const maxSpan = (bars: number): number => Math.max(8, bars * 1.15);

/** A view that stays near the song: never before bar 0, never far past the end. */
export function clampView(v: View, bars: number): View {
  const span = Math.min(maxSpan(bars), Math.max(MIN_SPAN, Number.isFinite(v.to - v.from) ? v.to - v.from : 16));
  const end = Math.max(bars + span * 0.25, span);
  const from = Math.min(Math.max(0, Number.isFinite(v.from) ? v.from : 0), end - span);
  return { from, to: from + span };
}

/** Zooms by `factor` (> 1 = closer) keeping `bar` where it is. */
export function zoomAt(v: View, bar: number, factor: number, bars: number): View {
  const span = Math.min(maxSpan(bars), Math.max(MIN_SPAN, (v.to - v.from) / factor));
  const share = (bar - v.from) / (v.to - v.from);
  return clampView({ from: bar - share * span, to: bar - share * span + span }, bars);
}

export const panBy = (v: View, d: number, bars: number): View => clampView({ from: v.from + d, to: v.to + d }, bars);

export const fitView = (bars: number): View => ({ from: 0, to: Math.max(4, bars * 1.02) });

/** Moves the view, if needed, so `bar` can be seen. */
export function reveal(v: View, bar: number, bars: number): View {
  const span = v.to - v.from;
  if (bar >= v.from && bar <= v.to - span * 0.05) return v;
  return clampView({ from: bar - span * 0.1, to: bar + span * 0.9 }, bars);
}

export interface Lane {
  key: string;
  part: string;
  source: Source | null;
  sourceId: string;
  /** The first lane of its part. */
  first: boolean;
  blocks: Block[];
}

export const laneKey = (b: Block, src: Source | undefined): string => `${partOf(b, src)}/${b.source}`;

/** One lane for each sound in each part, parts in their usual order. */
export function buildLanes(score: Pick<Score, "sources">, blocks: readonly Block[]): Lane[] {
  const sources = score.sources ?? [];
  const byId = new Map(sources.map((s, i) => [s.id, { s, i }]));
  const lanes = new Map<string, Lane & { order: number }>();
  const add = (part: string, sourceId: string): Lane & { order: number } => {
    const key = `${part}/${sourceId}`;
    let l = lanes.get(key);
    if (!l) {
      const hit = byId.get(sourceId);
      lanes.set(key, (l = { key, part, sourceId, source: hit?.s ?? null, first: false, blocks: [], order: hit?.i ?? sources.length }));
    }
    return l;
  };
  for (const b of blocks) add(partOf(b, byId.get(b.source)?.s), b.source).blocks.push(b);
  // A sound with no block still has its lane, to paste into.
  const used = new Set([...lanes.values()].map((l) => l.sourceId));
  for (const s of sources) if (!used.has(s.id)) add(s.lane || s.role || "music", s.id);
  const rank = (p: string): number => {
    const i = PART_ORDER.indexOf(p);
    return i < 0 ? PART_ORDER.length : i;
  };
  const out = [...lanes.values()].sort((a, b) => rank(a.part) - rank(b.part) || a.part.localeCompare(b.part) || a.order - b.order);
  out.forEach((l, i) => {
    l.first = i === 0 || out[i - 1]!.part !== l.part;
    l.blocks.sort((a, b) => a.bar - b.bar);
  });
  return out;
}

export const partLabel = (part: string, names?: Record<string, string>): string => {
  const n = names?.[part];
  if (n) return n;
  const words = part.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Room above and below the sound inside a lane. */
export const BLOCK_PAD = 3;

export type LineMode = "level" | "bloom";

/** Where a level (dB) sits in a block of height `h`: 0 dB at a quarter from the top. */
export function gainY(db: number, h: number): number {
  const v = Math.min(GAIN_MAX, Math.max(GAIN_MIN, db));
  return v >= 0 ? (1 - v / GAIN_MAX) * h * 0.25 : h * 0.25 + (v / GAIN_MIN) * h * 0.75;
}
export function gainFromY(y: number, h: number): number {
  const k = Math.min(1, Math.max(0, y / h));
  return k <= 0.25 ? (1 - k / 0.25) * GAIN_MAX : ((k - 0.25) / 0.75) * GAIN_MIN;
}
export const bloomY = (v: number, h: number): number => (1 - Math.min(4, Math.max(0, v)) / 4) * h;
export const bloomFromY = (y: number, h: number): number => Math.min(4, Math.max(0, (1 - y / h) * 4));

export type Zone = "body" | "trimStart" | "trimEnd" | "fadeIn" | "fadeOut" | "point" | "line";

export interface Hit {
  lane: number;
  block: Block | null;
  zone: Zone;
  /** The point's index for "point". */
  point: number;
}

export interface HitContext {
  lanes: readonly Lane[];
  laneH: number;
  view: View;
  width: number;
  mode: LineMode;
  selected: ReadonlySet<string>;
}

/** What is under (x, y); y is from the top of the first lane. */
export function hitTest(c: HitContext, x: number, y: number): Hit {
  const li = Math.floor(y / c.laneH);
  const lane = c.lanes[li];
  if (!lane) return { lane: li, block: null, zone: "body", point: -1 };
  const top = li * c.laneH + BLOCK_PAD;
  const h = c.laneH - BLOCK_PAD * 2;
  const reach = 6;
  // A block the pointer is inside wins over a neighbour's edge; the last drawn is on top.
  const under = (margin: number) =>
    [...lane.blocks].reverse().find((b) => x >= xOf(c.view, c.width, b.bar) - margin && x <= xOf(c.view, c.width, b.bar + b.bars) + margin);
  const b = under(0) ?? under(3);
  if (b) {
    const x0 = xOf(c.view, c.width, b.bar);
    const x1 = xOf(c.view, c.width, b.bar + b.bars);
    const edge = Math.min(8, Math.max(3, (x1 - x0) / 4));
    const hit = (zone: Zone, point = -1): Hit => ({ lane: li, block: b, zone, point });
    const selected = c.selected.has(b.id);
    const curve = (c.mode === "level" ? b.gain : b.bloom) ?? [];
    const py = (v: number) => top + (c.mode === "level" ? gainY(b.gainDb + v, h) : bloomY(v, h));
    for (let k = 0; k < curve.length; k++) {
      const p = curve[k]!;
      if (p.at < -1e-9 || p.at > b.bars + 1e-9) continue;
      if (Math.abs(x - xOf(c.view, c.width, b.bar + p.at)) <= reach && Math.abs(y - py(p.v)) <= reach) return hit("point", k);
    }
    // Fade handles sit on the top edge of a selected block.
    if (selected && y < top + 10 && x1 - x0 > 36) {
      const fi = xOf(c.view, c.width, b.bar + b.fadeIn);
      const fo = xOf(c.view, c.width, b.bar + b.bars - b.fadeOut);
      if (Math.abs(x - Math.max(fi, x0 + 12)) <= reach) return hit("fadeIn");
      if (Math.abs(x - Math.min(fo, x1 - 12)) <= reach) return hit("fadeOut");
    }
    if (x <= x0 + edge) return hit("trimStart");
    if (x >= x1 - edge) return hit("trimEnd");
    if (selected) {
      const at = (x - x0) / (x1 - x0);
      const v = c.mode === "level" ? valueAt(b.gain, at * b.bars, 0) : valueAt(b.bloom, at * b.bars, DIAL_BLOOM);
      if (Math.abs(y - py(v)) <= 4) return hit("line");
    }
    return hit("body");
  }
  return { lane: li, block: null, zone: "body", point: -1 };
}

/** The blocks whose drawing touches the box. */
export function blocksIn(c: HitContext, x0: number, y0: number, x1: number, y1: number): string[] {
  const [ax, bx] = x0 < x1 ? [x0, x1] : [x1, x0];
  const [ay, by] = y0 < y1 ? [y0, y1] : [y1, y0];
  const from = barAt(c.view, c.width, ax);
  const to = barAt(c.view, c.width, bx);
  const out: string[] = [];
  const last = Math.min(c.lanes.length - 1, Math.floor(by / c.laneH));
  for (let i = Math.max(0, Math.floor(ay / c.laneH)); i <= last; i++) {
    for (const b of c.lanes[i]!.blocks) if (b.bar < to && b.bar + b.bars > from) out.push(b.id);
  }
  return out;
}
