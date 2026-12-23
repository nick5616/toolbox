/**
 * Who gave what: read from the block IDs breeding writes ("…~a", "…~bx") and
 * the move IDs ("a3", "b1", "x2"). Mirrors modules/overprint/breed.
 */
import { kindOf, trackIndex, type Doc, type Print } from "../model";

export type Side = "a" | "b" | "";

export function origin(id: string): { side: Side; wild: boolean } {
  const tag = id.slice(id.lastIndexOf("~") + 1);
  if (!id.includes("~") || (tag[0] !== "a" && tag[0] !== "b")) return { side: "", wild: false };
  return { side: tag[0], wild: tag.endsWith("x") };
}

export const LANES = ["voice", "music", "bass", "drums"] as const;
export type Lane = (typeof LANES)[number];

export interface Piece {
  lane: Lane;
  from: number; // 0..1 of the print
  to: number;
  side: Side;
  wild: boolean;
  /** Moves lent by each parent, or made up. */
  moves: ("a" | "b" | "x")[];
}

export function piecesOf(doc: Doc, print: Print): Piece[] {
  const tracks = trackIndex(doc);
  const bars = Math.max(1, print.bars);
  const out: Piece[] = [];
  for (const b of print.blocks) {
    const at = tracks.get(b.source);
    if (!at || b.muted) continue;
    const kind = kindOf(at.track.role);
    const o = origin(b.id);
    out.push({
      lane: kind === "vocals" ? "voice" : kind,
      from: Math.max(0, b.bar / bars),
      to: Math.min(1, (b.bar + b.bars) / bars),
      side: o.side,
      wild: o.wild,
      moves: (b.moves ?? []).map((m) => (m.id[0] === "a" || m.id[0] === "b" ? m.id[0] : "x")),
    });
  }
  return out;
}

/** How much of a child's placed time came from each parent, 0..1 each. */
export function shares(pieces: Piece[]): { a: number; b: number } {
  const sum = { a: 0, b: 0 };
  for (const p of pieces) if (p.side) sum[p.side] += p.to - p.from;
  const all = sum.a + sum.b || 1;
  return { a: sum.a / all, b: sum.b / all };
}

/** Generations: a print with no parents on the sheet is the first. */
export function generations(prints: Print[]): Map<string, number> {
  const by = new Map(prints.map((p) => [p.id, p]));
  const out = new Map<string, number>();
  const walk = (id: string, seen: Set<string>): number => {
    const known = out.get(id);
    if (known !== undefined) return known;
    const p = by.get(id);
    if (!p || seen.has(id)) return 0;
    seen.add(id);
    const parents = p.parents.filter((q) => by.has(q));
    const g = parents.length ? 1 + Math.max(...parents.map((q) => walk(q, seen))) : 0;
    out.set(id, g);
    return g;
  };
  for (const p of prints) walk(p.id, new Set());
  return out;
}

export interface Node {
  print: Print;
  row: number;
  /** 0..1 across its row. */
  x: number;
}

/** The family a sheet has: everything that has parents or children, in rows by
 * generation, each row ordered under its parents. */
export function familyOf(prints: Print[], also = ""): { nodes: Node[]; rows: number; widest: number } {
  const by = new Map(prints.map((p) => [p.id, p]));
  const inFamily = new Set<string>(also ? [also] : []);
  for (const p of prints) {
    const parents = p.parents.filter((q) => by.has(q));
    if (parents.length) inFamily.add(p.id);
    for (const q of parents) inFamily.add(q);
  }
  const gen = generations(prints);
  const rows: Print[][] = [];
  for (const p of prints) if (inFamily.has(p.id)) (rows[gen.get(p.id) ?? 0] ??= []).push(p);
  const nodes: Node[] = [];
  const x = new Map<string, number>();
  let widest = 1;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const under = (p: Print) => {
      const xs = p.parents.flatMap((q) => (x.has(q) ? [x.get(q)!] : []));
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.5;
    };
    if (r > 0) row.sort((a, b) => under(a) - under(b));
    row.forEach((print, i) => {
      const at = (i + 0.5) / row.length;
      x.set(print.id, at);
      nodes.push({ print, row: r, x: at });
    });
    widest = Math.max(widest, row.length);
  }
  return { nodes, rows: rows.length, widest };
}
