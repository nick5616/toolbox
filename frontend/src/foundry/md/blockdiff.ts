/**
 * "What changed" between two spec versions (SPEC §9.2): a block-level diff. Blocks are the
 * pinnable units of anchors.ts. Same anchor and same text = unchanged; same anchor with other
 * text = changed; text found elsewhere = moved (unchanged); the rest is added or removed.
 */
import { anchorize, type Unit } from "./anchors";
import { parseMarkdown } from "./parse";

export type DiffStatus = "same" | "added" | "changed";

export interface RemovedBlock {
  /** Anchor of the new-document block this one followed ("" = at the start). */
  after: string;
  /** Anchor the block had in the old document. */
  anchor: string;
  text: string;
}

export interface BlockDiff {
  /** Status by anchor of the NEW document. */
  status: Record<string, DiffStatus>;
  /** The old text of changed blocks, by anchor of the new document. */
  was: Record<string, string>;
  removed: RemovedBlock[];
  counts: { added: number; removed: number; changed: number };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

export function unitsOf(source: string): Unit[] {
  return anchorize(parseMarkdown(source)).units;
}

export function diffUnits(prev: readonly Unit[], next: readonly Unit[]): BlockDiff {
  const status: Record<string, DiffStatus> = {};
  const was: Record<string, string> = {};
  const oldByAnchor = new Map<string, number>();
  prev.forEach((u, i) => oldByAnchor.set(u.anchor, i));
  const used = new Set<number>();
  /** old index -> new index */
  const pair = new Map<number, number>();

  const key = (u: Unit) => `${u.kind}|${norm(u.text)}`;
  const pairUp = (oi: number, j: number, st: DiffStatus) => {
    used.add(oi);
    pair.set(oi, j);
    status[next[j]!.anchor] = st;
    if (st === "changed") was[next[j]!.anchor] = prev[oi]!.text;
  };
  // pass 1: same anchor and same text
  const left: number[] = [];
  next.forEach((u, j) => {
    const oi = oldByAnchor.get(u.anchor);
    if (oi !== undefined && key(prev[oi]!) === key(u)) pairUp(oi, j, "same");
    else left.push(j);
  });
  // pass 2: identical text elsewhere (moved or renumbered)
  const byText = new Map<string, number[]>();
  prev.forEach((u, i) => {
    if (used.has(i)) return;
    const list = byText.get(key(u));
    if (list) list.push(i);
    else byText.set(key(u), [i]);
  });
  const left2: number[] = [];
  for (const j of left) {
    const u = next[j]!;
    const oi = norm(u.text) === "" ? undefined : byText.get(key(u))?.shift();
    if (oi !== undefined) pairUp(oi, j, "same");
    else left2.push(j);
  }
  // pass 3: same anchor, other text
  for (const j of left2) {
    const u = next[j]!;
    const oi = oldByAnchor.get(u.anchor);
    if (oi !== undefined && !used.has(oi)) pairUp(oi, j, "changed");
    else status[u.anchor] = "added";
  }

  const removed: RemovedBlock[] = [];
  let lastNew = "";
  prev.forEach((u, i) => {
    const j = pair.get(i);
    if (j !== undefined) {
      lastNew = next[j]!.anchor;
      return;
    }
    removed.push({ after: lastNew, anchor: u.anchor, text: u.text });
  });

  let added = 0;
  let changed = 0;
  for (const s of Object.values(status)) {
    if (s === "added") added++;
    else if (s === "changed") changed++;
  }
  return { status, was, removed, counts: { added, removed: removed.length, changed } };
}

/** Diffs two markdown documents. */
export function diffMarkdown(prev: string, next: string): BlockDiff {
  return diffUnits(unitsOf(prev), unitsOf(next));
}
