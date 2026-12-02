/**
 * "Your order" (docs/specs/picks-free.md §2): every picture of the session,
 * best first, as the user arranged it by moving pictures anywhere (Lineup,
 * elimination heats, the inspector). `doc.order` is empty until the first
 * move; until then the order is the ranking's (pictures ranked across setups,
 * then each setup's ranking) and then shooting order. The first move writes
 * that derived order into `doc.order` and changes it. Pure; no React.
 */
import type { Doc } from "./logic";

/** Cache of effectiveOrder per document object (documents are immutable). */
const cache = new WeakMap<Doc, { order: number[]; pos: Int32Array }>();

function derive(doc: Doc): number[] {
  const n = doc.items.length;
  const seen = new Uint8Array(n);
  const out: number[] = [];
  const add = (list: readonly number[] | undefined) => {
    for (const i of list ?? []) {
      if (Number.isInteger(i) && i >= 0 && i < n && !seen[i]) {
        seen[i] = 1;
        out.push(i);
      }
    }
  };
  if (doc.order && doc.order.length > 0) add(doc.order);
  else if (doc.rank) {
    add(doc.rank.ranked);
    for (const g of doc.rank.inGroup) add(g);
  }
  for (let i = 0; i < n; i++) {
    if (!seen[i]) out.push(i);
  }
  return out;
}

function entry(doc: Doc): { order: number[]; pos: Int32Array } {
  let e = cache.get(doc);
  if (!e) {
    const order = derive(doc);
    const pos = new Int32Array(doc.items.length);
    order.forEach((item, p) => (pos[item] = p));
    e = { order, pos };
    cache.set(doc, e);
  }
  return e;
}

/** Every picture, best first: `doc.order` repaired into a permutation, or the ranking's order then shooting order. Don't mutate it. */
export function effectiveOrder(doc: Doc): readonly number[] {
  return entry(doc).order;
}

/** The place of picture `item` in effectiveOrder (0 = best); -1 when out of range. */
export function placeOf(doc: Doc, item: number): number {
  const pos = entry(doc).pos;
  return item >= 0 && item < pos.length ? (pos[item] ?? -1) : -1;
}

/** `items` sorted by their place in your order (a new array). */
export function sortByOrder(doc: Doc, items: readonly number[]): number[] {
  const pos = entry(doc).pos;
  return items.slice().sort((a, b) => (pos[a] ?? 0) - (pos[b] ?? 0));
}

/** Whether the user has arranged an order (doc.order is set). */
export function hasOwnOrder(doc: Doc): boolean {
  return (doc.order?.length ?? 0) > 0;
}

/**
 * Moves `items` (kept in their current relative order) to just before
 * picture `before` (null = the very end). `before` inside `items` moves
 * them before the first picture after it that isn't moving. Returns the same
 * document when nothing changes.
 */
export function moveItems(doc: Doc, items: readonly number[], before: number | null): Doc {
  const n = doc.items.length;
  const moving = new Set(items.filter((i) => Number.isInteger(i) && i >= 0 && i < n));
  if (moving.size === 0) return doc;
  const order = effectiveOrder(doc);
  let anchor = before;
  if (anchor !== null && moving.has(anchor)) {
    const at = placeOf(doc, anchor);
    anchor = null;
    for (let p = at + 1; p < order.length; p++) {
      const i = order[p];
      if (i !== undefined && !moving.has(i)) {
        anchor = i;
        break;
      }
    }
  }
  const block = order.filter((i) => moving.has(i));
  const rest = order.filter((i) => !moving.has(i));
  const at = anchor === null ? rest.length : rest.indexOf(anchor);
  const next = [...rest.slice(0, at < 0 ? rest.length : at), ...block, ...rest.slice(at < 0 ? rest.length : at)];
  if (hasOwnOrder(doc) && next.every((v, k) => v === order[k])) return doc;
  return { ...doc, order: next };
}

/**
 * Moves `items` one place (dir -1 = earlier/better, 1 = later) among the
 * pictures `within` (the ones on screen, any order), past the nearest
 * neighbour there that isn't moving. Same document when already at the edge.
 */
export function moveBy(doc: Doc, items: readonly number[], dir: -1 | 1, within: readonly number[]): Doc {
  const moving = new Set(items);
  const shown = sortByOrder(doc, within);
  const places = shown.map((i, k) => (moving.has(i) ? k : -1)).filter((k) => k >= 0);
  if (places.length === 0) return doc;
  if (dir < 0) {
    const first = places[0] ?? 0;
    let k = first - 1;
    while (k >= 0 && moving.has(shown[k] ?? -1)) k--;
    if (k < 0) return doc;
    return moveItems(doc, items, shown[k] ?? null);
  }
  const last = places[places.length - 1] ?? 0;
  let k = last + 1;
  while (k < shown.length && moving.has(shown[k] ?? -1)) k++;
  if (k >= shown.length) return doc;
  return moveItems(doc, items, nextAfter(doc, shown[k] ?? -1, moving));
}

/** The first picture after `item` in your order that isn't in `moving` (null = none: the end). */
function nextAfter(doc: Doc, item: number, moving: ReadonlySet<number>): number | null {
  const order = effectiveOrder(doc);
  for (let q = placeOf(doc, item) + 1; q < order.length; q++) {
    const i = order[q];
    if (i !== undefined && !moving.has(i)) return i;
  }
  return null;
}

/** Moves `items` to the top (edge "top") or bottom of the pictures `within`. */
export function moveToEdge(doc: Doc, items: readonly number[], edge: "top" | "bottom", within: readonly number[]): Doc {
  const moving = new Set(items);
  const shown = sortByOrder(doc, within).filter((i) => !moving.has(i));
  if (shown.length === 0) return doc;
  if (edge === "top") return moveItems(doc, items, shown[0] ?? null);
  return moveItems(doc, items, nextAfter(doc, shown[shown.length - 1] ?? -1, moving));
}

/**
 * Moves `items` so the first of them is at place `place` (1-based) among the
 * pictures `within` (the others follow it). Place beyond the end = the end.
 */
export function moveToPlace(doc: Doc, items: readonly number[], place: number, within: readonly number[]): Doc {
  const moving = new Set(items);
  const shown = sortByOrder(doc, within).filter((i) => !moving.has(i));
  const k = Math.max(0, Math.floor(place) - 1);
  if (k >= shown.length) return moveToEdge(doc, items, "bottom", within);
  return moveItems(doc, items, shown[k] ?? null);
}

/** Forgets your order: back to the ranking's order, then shooting order. */
export function clearOrder(doc: Doc): Doc {
  return hasOwnOrder(doc) ? { ...doc, order: [] } : doc;
}
