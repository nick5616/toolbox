/**
 * The desktop's shortcut grid (Phase 28 §8.1): 88 × 84 px cells that flow down
 * columns from the top left. Pure functions only (no React, no DOM), so the
 * layout, moves, rubber band and arrow keys are table-tested.
 */
export const CELL_W = 88;
export const CELL_H = 84;
/** Space between the desktop's edge and the first cell. */
export const GRID_PAD = 8;

export interface Cell {
  col: number;
  row: number;
}

export interface GridSize {
  cols: number;
  rows: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed extends Cell {
  key: string;
}

export type Direction = "left" | "right" | "up" | "down";

/** How many whole cells fit in the area (never fewer than one). `reserveRight` keeps room for the widgets column. */
export function gridSize(area: { w: number; h: number }, reserveRight = 0): GridSize {
  return {
    cols: Math.max(1, Math.floor((area.w - reserveRight - GRID_PAD * 2) / CELL_W)),
    rows: Math.max(1, Math.floor((area.h - GRID_PAD * 2) / CELL_H)),
  };
}

export function cellRect(c: Cell): Rect {
  return { x: GRID_PAD + c.col * CELL_W, y: GRID_PAD + c.row * CELL_H, w: CELL_W, h: CELL_H };
}

/** The cell under a point (coordinates relative to the desktop), clamped to the grid. */
export function cellAt(x: number, y: number, size: GridSize): Cell {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { col: 0, row: 0 };
  return {
    col: Math.min(size.cols - 1, Math.max(0, Math.floor((x - GRID_PAD) / CELL_W))),
    row: Math.min(size.rows - 1, Math.max(0, Math.floor((y - GRID_PAD) / CELL_H))),
  };
}

const idx = (c: Cell, rows: number) => c.col * rows + c.row;
const cellOf = (i: number, rows: number): Cell => ({ col: Math.floor(i / rows), row: i % rows });
const ck = (c: Cell) => `${c.col},${c.row}`;

/**
 * Resolves stored positions into a collision-free layout. An item whose cell
 * is outside the grid (the window got smaller) or taken goes to the next free
 * cell in column order from where it wanted to be. Stored positions are never
 * rewritten by this; only a user's move saves.
 */
export function placeShortcuts(items: readonly Placed[], size: GridSize): Map<string, Cell> {
  const out = new Map<string, Cell>();
  const taken = new Set<string>();
  const order = items.map((it, i) => ({ it, i })).sort((a, b) => a.it.col - b.it.col || a.it.row - b.it.row || a.i - b.i);
  for (const { it } of order) {
    let want: Cell = { col: Math.min(size.cols - 1, Math.max(0, it.col)), row: Math.min(size.rows - 1, Math.max(0, it.row)) };
    let i = idx(want, size.rows);
    while (taken.has(ck(want))) {
      i++;
      want = cellOf(i, size.rows);
    }
    taken.add(ck(want));
    out.set(it.key, want);
  }
  return out;
}

/**
 * Moves a set of items by whole cells. The group stays inside the grid (the
 * move is limited, not wrapped); whatever sat in the target cells is pushed to
 * the next free cell.
 */
export function moveShortcuts(layout: ReadonlyMap<string, Cell>, moving: ReadonlySet<string>, dcol: number, drow: number, size: GridSize): Map<string, Cell> {
  const group = [...layout].filter(([k]) => moving.has(k));
  if (group.length === 0) return new Map(layout);
  const minC = Math.min(...group.map(([, c]) => c.col));
  const maxC = Math.max(...group.map(([, c]) => c.col));
  const minR = Math.min(...group.map(([, c]) => c.row));
  const maxR = Math.max(...group.map(([, c]) => c.row));
  const dc = Math.max(-minC, Math.min(size.cols - 1 - maxC, dcol));
  const dr = Math.max(-minR, Math.min(size.rows - 1 - maxR, drow));
  const out = new Map<string, Cell>();
  const taken = new Set<string>();
  for (const [k, c] of group) {
    const n = { col: c.col + dc, row: c.row + dr };
    out.set(k, n);
    taken.add(ck(n));
  }
  const rest = [...layout].filter(([k]) => !moving.has(k)).sort((a, b) => a[1].col - b[1].col || a[1].row - b[1].row);
  for (const [k, c] of rest) {
    let n = c;
    let i = idx(n, size.rows);
    while (taken.has(ck(n))) {
      i++;
      n = cellOf(i, size.rows);
    }
    taken.add(ck(n));
    out.set(k, n);
  }
  return out;
}

/** Column-major order of a layout (the order a shift-click range and "arrange" use). */
export function columnOrder(layout: ReadonlyMap<string, Cell>): string[] {
  return [...layout].sort((a, b) => a[1].col - b[1].col || a[1].row - b[1].row).map(([k]) => k);
}

/** The keys from `a` to `b` in column order, inclusive. */
export function rangeBetween(layout: ReadonlyMap<string, Cell>, a: string, b: string): string[] {
  const order = columnOrder(layout);
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return j >= 0 ? [b] : [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** "Arrange by name": column-major from the top left, names compared without case. */
export function arrangeByName(items: readonly { key: string; name: string }[], size: GridSize): Map<string, Cell> {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.key.localeCompare(b.key));
  return new Map(sorted.map((it, i) => [it.key, cellOf(i, size.rows)]));
}

/** Keys of the items whose cell meets the rectangle (rubber band). */
export function hitsInRect(layout: ReadonlyMap<string, Cell>, r: Rect): string[] {
  const out: string[] = [];
  for (const [k, c] of layout) {
    const cr = cellRect(c);
    if (cr.x < r.x + r.w && cr.x + cr.w > r.x && cr.y < r.y + r.h && cr.y + cr.h > r.y) out.push(k);
  }
  return out;
}

/** The item an arrow key moves to (the nearest in that direction), or the same key when there is none. */
export function neighbour(layout: ReadonlyMap<string, Cell>, from: string, dir: Direction): string {
  const here = layout.get(from);
  if (!here) return from;
  let best: { key: string; score: number } | null = null;
  for (const [k, c] of layout) {
    if (k === from) continue;
    const dc = c.col - here.col;
    const dr = c.row - here.row;
    let score: number | null = null;
    if (dir === "left" && dc < 0) score = -dc * 1000 + Math.abs(dr);
    else if (dir === "right" && dc > 0) score = dc * 1000 + Math.abs(dr);
    else if (dir === "up" && dc === 0 && dr < 0) score = -dr;
    else if (dir === "down" && dc === 0 && dr > 0) score = dr;
    if (score !== null && (!best || score < best.score)) best = { key: k, score };
  }
  return best ? best.key : from;
}

/** The nearest free cell to a wanted one (a new shortcut dropped on a taken cell). */
export function freeCellNear(layout: ReadonlyMap<string, Cell>, want: Cell, size: GridSize): Cell {
  const taken = new Set([...layout.values()].map(ck));
  let n = want;
  let i = idx(n, size.rows);
  while (taken.has(ck(n))) {
    i++;
    n = cellOf(i, size.rows);
  }
  return n;
}
