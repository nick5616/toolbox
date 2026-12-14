/**
 * Boards' document logic (Phase 28 Part B §B2.4): pure functions over the
 * `Board` document, geometry for the canvas and the export. No React, no
 * bindings calls. The Go side (`modules/boards`) validates the same limits.
 */
import type { Board, BoardArrow, BoardTile, BoardView } from "@/lib/api";

/** A tile as the editor holds it: no null colour list. */
export type Tile = Omit<BoardTile, "colors"> & { colors: string[] };

/** The board as the editor holds it: no null lists. */
export interface Doc extends Omit<Board, "tiles" | "arrows"> {
  tiles: Tile[];
  arrows: BoardArrow[];
}

export const MODULE_ID = "boards";

// Limits (modules/boards/document.go).
export const MAX_TILES = 500;
export const MAX_ARROWS = 1000;
export const MAX_TEXT = 5000;
export const MIN_SIZE = 16;
export const MAX_SIZE = 8000;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 6;

export type TileKind = "image" | "video" | "swatch" | "text" | "link" | "audio" | "note" | "group";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The height of a group's title strip, in canvas units. */
export const GROUP_STRIP = 36;
/** How far around a group's frame still counts as grabbing it. */
export const GROUP_EDGE = 10;

export const FILLS = ["", "#2b3340", "#3a2f2a", "#2c3a30", "#2a3a44", "#3a2c44", "#44352a"] as const;

export const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".tif", ".tiff", ".bmp"];
export const VIDEO_EXTS = [".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi", ".wmv"];
export const AUDIO_EXTS = [".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".aiff", ".aif"];
export const NOTE_EXTS = [".md", ".markdown"];
export const BOARD_EXTS = [...IMAGE_EXTS, ...VIDEO_EXTS, ...AUDIO_EXTS, ...NOTE_EXTS];

const extOf = (p: string): string => {
  const i = p.lastIndexOf(".");
  return i < 0 ? "" : p.slice(i).toLowerCase();
};

/** The tile a file becomes, or null when it can't go on a board. */
export function kindOfFile(path: string): TileKind | null {
  const e = extOf(path);
  if (IMAGE_EXTS.includes(e)) return "image";
  if (VIDEO_EXTS.includes(e)) return "video";
  if (AUDIO_EXTS.includes(e)) return "audio";
  if (NOTE_EXTS.includes(e)) return "note";
  return null;
}

export const isWebUrl = (s: string): boolean => /^https?:\/\/[^\s/]+/i.test(s.trim());

export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

let counter = 0;
export function newId(prefix = "t"): string {
  counter += 1;
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

export function emptyBoard(): Doc {
  return { version: 1, tiles: [], arrows: [], view: { x: 0, y: 0, zoom: 1 }, grid: "dots" };
}

/** Makes the generated types' `T[] | null` safe to use. */
export function sanitizeBoard(raw: Board): Doc {
  return {
    ...raw,
    version: 1,
    tiles: (raw.tiles ?? []).map((t) => ({ ...t, colors: t.colors ?? [] })),
    arrows: raw.arrows ?? [],
    view: raw.view && raw.view.zoom > 0 ? raw.view : { x: 0, y: 0, zoom: 1 },
    grid: raw.grid === "lines" || raw.grid === "none" ? raw.grid : "dots",
  };
}

export const tileRect = (t: Pick<Tile, "x" | "y" | "w" | "h">): Rect => ({ x: t.x, y: t.y, w: t.w, h: t.h });

export const rectsIntersect = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const rectContains = (outer: Rect, inner: Rect): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export function unionRect(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function tilesBounds(tiles: readonly Tile[]): Rect | null {
  return unionRect(tiles.map(tileRect));
}

export const findTile = (doc: Doc, id: string): Tile | undefined => doc.tiles.find((t) => t.id === id);

// ---- tiles -------------------------------------------------------------------------------------

export const DEFAULT_SIZE: Record<TileKind, { w: number; h: number }> = {
  image: { w: 320, h: 240 },
  video: { w: 320, h: 180 },
  swatch: { w: 240, h: 80 },
  text: { w: 240, h: 140 },
  link: { w: 280, h: 120 },
  audio: { w: 280, h: 84 },
  note: { w: 260, h: 160 },
  group: { w: 480, h: 320 },
};

export function blankTile(kind: TileKind, at: Point, patch: Partial<Tile> = {}): Tile {
  const s = DEFAULT_SIZE[kind];
  return {
    id: newId(),
    kind,
    x: Math.round(at.x - s.w / 2),
    y: Math.round(at.y - s.h / 2),
    w: s.w,
    h: s.h,
    path: "",
    url: "",
    title: "",
    text: "",
    colors: [],
    fill: "",
    stillMs: 0,
    preview: "",
    source: "",
    ...patch,
  };
}

/**
 * Gives new tiles positions in rows, the block centred on `centre` (where the
 * user is looking), wrapping at `rowWidth`. Returns copies.
 */
export function placeAround(tiles: readonly Tile[], centre: Point, rowWidth = 1400, gap = 24): Tile[] {
  const rows: Tile[][] = [[]];
  let x = 0;
  for (const t of tiles) {
    if (x > 0 && x + t.w > rowWidth) {
      rows.push([]);
      x = 0;
    }
    rows[rows.length - 1]?.push(t);
    x += t.w + gap;
  }
  const heights = rows.map((r) => Math.max(0, ...r.map((t) => t.h)));
  const widths = rows.map((r) => r.reduce((n, t) => n + t.w, 0) + gap * Math.max(0, r.length - 1));
  const totalH = heights.reduce((n, h) => n + h, 0) + gap * Math.max(0, rows.length - 1);
  const out: Tile[] = [];
  let y = centre.y - totalH / 2;
  rows.forEach((row, ri) => {
    let rx = centre.x - Math.max(...widths) / 2;
    for (const t of row) {
      out.push({ ...t, x: Math.round(rx), y: Math.round(y) });
      rx += t.w + gap;
    }
    y += (heights[ri] ?? 0) + gap;
  });
  return out;
}

/** Appends tiles (up to the limit); returns how many fit. */
export function addTiles(doc: Doc, tiles: readonly Tile[]): { doc: Doc; added: number } {
  const room = Math.max(0, MAX_TILES - doc.tiles.length);
  const take = tiles.slice(0, room);
  if (take.length === 0) return { doc, added: 0 };
  // Groups sit behind everything else.
  const groups = take.filter((t) => t.kind === "group");
  const rest = take.filter((t) => t.kind !== "group");
  return { doc: { ...doc, tiles: [...groups, ...doc.tiles, ...rest] }, added: take.length };
}

export function patchTiles(doc: Doc, ids: ReadonlySet<string>, patch: (t: Tile) => Partial<Tile>): Doc {
  let changed = false;
  const tiles = doc.tiles.map((t) => {
    if (!ids.has(t.id)) return t;
    const p = patch(t);
    if (Object.entries(p).every(([k, v]) => (t as unknown as Record<string, unknown>)[k] === v)) return t;
    changed = true;
    return { ...t, ...p };
  });
  return changed ? { ...doc, tiles } : doc;
}

export const patchTile = (doc: Doc, id: string, patch: Partial<Tile>): Doc => patchTiles(doc, new Set([id]), () => patch);

/** The groups' members: tiles whose centre lies inside a group in `ids` (and aren't groups themselves). */
export function groupMembers(doc: Doc, ids: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const g of doc.tiles) {
    if (g.kind !== "group" || !ids.has(g.id)) continue;
    for (const t of doc.tiles) {
      if (t.kind === "group" || ids.has(t.id)) continue;
      const cx = t.x + t.w / 2;
      const cy = t.y + t.h / 2;
      if (cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h) out.add(t.id);
    }
  }
  return out;
}

/** Everything that moves when `ids` move: the tiles and the members of any group among them. */
export function moveSet(doc: Doc, ids: ReadonlySet<string>): Set<string> {
  const all = new Set(ids);
  for (const m of groupMembers(doc, ids)) all.add(m);
  return all;
}

export function moveTiles(doc: Doc, ids: ReadonlySet<string>, dx: number, dy: number): Doc {
  if (dx === 0 && dy === 0) return doc;
  return patchTiles(doc, ids, (t) => ({ x: Math.round(t.x + dx), y: Math.round(t.y + dy) }));
}

export function setRect(doc: Doc, id: string, r: Rect): Doc {
  const w = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(r.w)));
  const h = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(r.h)));
  return patchTile(doc, id, { x: Math.round(r.x), y: Math.round(r.y), w, h });
}

export function deleteTiles(doc: Doc, ids: ReadonlySet<string>): Doc {
  if (ids.size === 0) return doc;
  return {
    ...doc,
    tiles: doc.tiles.filter((t) => !ids.has(t.id)),
    arrows: doc.arrows.filter((a) => !ids.has(a.from) && !ids.has(a.to)),
  };
}

export function bringToFront(doc: Doc, ids: ReadonlySet<string>): Doc {
  const moved = doc.tiles.filter((t) => ids.has(t.id) && t.kind !== "group");
  if (moved.length === 0) return doc;
  return { ...doc, tiles: [...doc.tiles.filter((t) => !moved.includes(t)), ...moved] };
}

export function sendToBack(doc: Doc, ids: ReadonlySet<string>): Doc {
  const moved = doc.tiles.filter((t) => ids.has(t.id) && t.kind !== "group");
  if (moved.length === 0) return doc;
  const rest = doc.tiles.filter((t) => !moved.includes(t));
  const groups = rest.filter((t) => t.kind === "group");
  return { ...doc, tiles: [...groups, ...moved, ...rest.filter((t) => t.kind !== "group")] };
}

/** Copies tiles (and the arrows between them) a little down and right; returns the copies' ids. */
export function duplicateTiles(doc: Doc, ids: ReadonlySet<string>, offset = 32): { doc: Doc; ids: string[] } {
  const src = doc.tiles.filter((t) => ids.has(t.id));
  const room = MAX_TILES - doc.tiles.length;
  if (src.length === 0 || room <= 0) return { doc, ids: [] };
  const take = src.slice(0, room);
  const map = new Map<string, string>();
  const copies = take.map((t) => {
    const id = newId();
    map.set(t.id, id);
    return { ...t, id, x: t.x + offset, y: t.y + offset, colors: [...t.colors] };
  });
  const arrows: BoardArrow[] = doc.arrows
    .filter((a) => map.has(a.from) && map.has(a.to))
    .map((a) => ({ ...a, id: newId("a"), from: map.get(a.from) ?? a.from, to: map.get(a.to) ?? a.to }));
  const next = addTiles(doc, copies).doc;
  return { doc: { ...next, arrows: [...next.arrows, ...arrows].slice(0, MAX_ARROWS) }, ids: copies.map((c) => c.id) };
}

// ---- align, distribute, size -------------------------------------------------------------------

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

export function alignTiles(doc: Doc, ids: ReadonlySet<string>, mode: AlignMode): Doc {
  const sel = doc.tiles.filter((t) => ids.has(t.id));
  const box = unionRect(sel.map(tileRect));
  if (!box || sel.length < 2) return doc;
  return patchTiles(doc, ids, (t) => {
    switch (mode) {
      case "left":
        return { x: box.x };
      case "center":
        return { x: Math.round(box.x + (box.w - t.w) / 2) };
      case "right":
        return { x: box.x + box.w - t.w };
      case "top":
        return { y: box.y };
      case "middle":
        return { y: Math.round(box.y + (box.h - t.h) / 2) };
      case "bottom":
        return { y: box.y + box.h - t.h };
    }
  });
}

/** Spaces three or more tiles evenly between the outermost two. */
export function distributeTiles(doc: Doc, ids: ReadonlySet<string>, axis: "x" | "y"): Doc {
  const sel = doc.tiles.filter((t) => ids.has(t.id));
  if (sel.length < 3) return doc;
  const size = (t: Tile) => (axis === "x" ? t.w : t.h);
  const pos = (t: Tile) => (axis === "x" ? t.x : t.y);
  const sorted = [...sel].sort((a, b) => pos(a) - pos(b) || a.id.localeCompare(b.id));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return doc;
  const total = sorted.reduce((n, t) => n + size(t), 0);
  const span = pos(last) + size(last) - pos(first);
  const gap = (span - total) / (sorted.length - 1);
  const target = new Map<string, number>();
  let at = pos(first);
  for (const t of sorted) {
    target.set(t.id, Math.round(at));
    at += size(t) + gap;
  }
  return patchTiles(doc, ids, (t) => (axis === "x" ? { x: target.get(t.id) ?? t.x } : { y: target.get(t.id) ?? t.y }));
}

/** Gives every selected tile the size of the first one (keeping each tile's top-left). */
export function matchSize(doc: Doc, ids: readonly string[], which: "w" | "h" | "both"): Doc {
  const ref = ids.length > 0 ? findTile(doc, ids[0] ?? "") : undefined;
  if (!ref || ids.length < 2) return doc;
  return patchTiles(doc, new Set(ids), () => ({ ...(which !== "h" ? { w: ref.w } : {}), ...(which !== "w" ? { h: ref.h } : {}) }));
}

// ---- groups and arrows -------------------------------------------------------------------------

const GROUP_PAD = 28;

/** A group frame around the tiles in `ids` (it goes behind everything). Null when nothing is selected. */
export function groupAround(doc: Doc, ids: ReadonlySet<string>, title: string): { doc: Doc; id: string } | null {
  const sel = doc.tiles.filter((t) => ids.has(t.id) && t.kind !== "group");
  const box = unionRect(sel.map(tileRect));
  if (!box || doc.tiles.length >= MAX_TILES) return null;
  const g = blankTile("group", { x: 0, y: 0 }, {
    title,
    x: Math.round(box.x - GROUP_PAD),
    y: Math.round(box.y - GROUP_PAD - GROUP_STRIP),
    w: Math.min(MAX_SIZE, Math.round(box.w + GROUP_PAD * 2)),
    h: Math.min(MAX_SIZE, Math.round(box.h + GROUP_PAD * 2 + GROUP_STRIP)),
  });
  return { doc: addTiles(doc, [g]).doc, id: g.id };
}

export function addArrow(doc: Doc, from: string, to: string, label = ""): Doc {
  if (from === to || !findTile(doc, from) || !findTile(doc, to)) return doc;
  if (doc.arrows.some((a) => (a.from === from && a.to === to) || (a.from === to && a.to === from))) return doc;
  if (doc.arrows.length >= MAX_ARROWS) return doc;
  return { ...doc, arrows: [...doc.arrows, { id: newId("a"), from, to, label }] };
}

export const removeArrow = (doc: Doc, id: string): Doc => ({ ...doc, arrows: doc.arrows.filter((a) => a.id !== id) });

export const patchArrow = (doc: Doc, id: string, patch: Partial<BoardArrow>): Doc => ({
  ...doc,
  arrows: doc.arrows.map((a) => (a.id === id ? { ...a, ...patch } : a)),
});

/** The line between two tiles, from the edge of one to the edge of the other. */
export function arrowLine(a: Rect, b: Rect): { x1: number; y1: number; x2: number; y2: number } {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const p1 = edgePoint(a, ca, cb);
  const p2 = edgePoint(b, cb, ca);
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

/** Where the ray from the rect's centre `c` toward `toward` leaves the rect. */
function edgePoint(r: Rect, c: Point, toward: Point): Point {
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Infinity : r.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : r.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

// ---- hit testing -------------------------------------------------------------------------------

const inRect = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** The tile under a canvas point: topmost tile first, then a group by its title strip or edge. */
export function hitTile(doc: Doc, x: number, y: number, slop = 0): string | null {
  for (let i = doc.tiles.length - 1; i >= 0; i--) {
    const t = doc.tiles[i];
    if (t && t.kind !== "group" && inRect({ x: t.x - slop, y: t.y - slop, w: t.w + slop * 2, h: t.h + slop * 2 }, x, y)) return t.id;
  }
  for (let i = doc.tiles.length - 1; i >= 0; i--) {
    const g = doc.tiles[i];
    if (!g || g.kind !== "group") continue;
    const outer = { x: g.x - GROUP_EDGE, y: g.y - GROUP_EDGE, w: g.w + GROUP_EDGE * 2, h: g.h + GROUP_EDGE * 2 };
    if (!inRect(outer, x, y)) continue;
    const inner = { x: g.x + GROUP_EDGE, y: g.y + GROUP_STRIP, w: g.w - GROUP_EDGE * 2, h: g.h - GROUP_STRIP - GROUP_EDGE };
    if (!inRect(inner, x, y)) return g.id;
  }
  return null;
}

/** Tiles a marquee selects: touching tiles, and groups only when wholly inside it. */
export function tilesInRect(doc: Doc, r: Rect): string[] {
  return doc.tiles.filter((t) => (t.kind === "group" ? rectContains(r, tileRect(t)) : rectsIntersect(r, tileRect(t)))).map((t) => t.id);
}

// ---- the view ----------------------------------------------------------------------------------

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const toWorld = (v: BoardView, sx: number, sy: number): Point => ({ x: v.x + sx / v.zoom, y: v.y + sy / v.zoom });
export const toScreen = (v: BoardView, wx: number, wy: number): Point => ({ x: (wx - v.x) * v.zoom, y: (wy - v.y) * v.zoom });

/** Zooms by `factor` keeping the canvas point under the screen point (sx, sy) where it is. */
export function zoomAt(v: BoardView, factor: number, sx: number, sy: number): BoardView {
  const zoom = clampZoom(v.zoom * factor);
  if (zoom === v.zoom) return v;
  const w = toWorld(v, sx, sy);
  return { x: w.x - sx / zoom, y: w.y - sy / zoom, zoom };
}

export function panBy(v: BoardView, dsx: number, dsy: number): BoardView {
  return { ...v, x: v.x - dsx / v.zoom, y: v.y - dsy / v.zoom };
}

/** A view that shows `r` centred with a margin (never zoomed in past 1× for a small area). */
export function fitView(r: Rect | null, vw: number, vh: number, margin = 48, maxZoom = 1): BoardView {
  if (!r || vw <= 0 || vh <= 0) return { x: 0, y: 0, zoom: 1 };
  const zoom = clampZoom(Math.min(maxZoom, (vw - margin * 2) / Math.max(r.w, 1), (vh - margin * 2) / Math.max(r.h, 1)));
  return { x: r.x + r.w / 2 - vw / 2 / zoom, y: r.y + r.h / 2 - vh / 2 / zoom, zoom };
}

/** The canvas rectangle a viewport of vw×vh shows. */
export function viewRect(v: BoardView, vw: number, vh: number): Rect {
  return { x: v.x, y: v.y, w: vw / v.zoom, h: vh / v.zoom };
}

// ---- merging -----------------------------------------------------------------------------------

/**
 * Tiles and arrows `fresh` has that `current` doesn't (a job added them while
 * the board was open) are appended; nothing else changes.
 */
export function mergeNewTiles(current: Doc, fresh: Doc): Doc {
  const have = new Set(current.tiles.map((t) => t.id));
  const tiles = fresh.tiles.filter((t) => !have.has(t.id));
  if (tiles.length === 0) return current;
  const added = addTiles(current, tiles).doc;
  const ids = new Set(added.tiles.map((t) => t.id));
  const haveArrows = new Set(added.arrows.map((a) => a.id));
  const arrows = fresh.arrows.filter((a) => !haveArrows.has(a.id) && ids.has(a.from) && ids.has(a.to));
  return arrows.length > 0 ? { ...added, arrows: [...added.arrows, ...arrows] } : added;
}

/** The pictures on the board (or in `ids`), in stacking order. */
export function picturePaths(doc: Doc, ids?: ReadonlySet<string>): string[] {
  return doc.tiles.filter((t) => t.kind === "image" && t.path !== "" && (!ids || ids.size === 0 || ids.has(t.id))).map((t) => t.path);
}

/** The plain-text label of a tile (selection bar, tooltips). */
export function tileLabel(t: Tile): string {
  switch (t.kind) {
    case "image":
    case "video":
    case "audio":
    case "note":
      return baseName(t.path);
    case "link":
      return t.title || hostOf(t.url);
    case "text":
      return t.text.split("\n")[0]?.slice(0, 40) || "Text card";
    case "swatch":
      return t.colors.length === 1 ? (t.colors[0] ?? "Colours") : `${t.colors.length} colours`;
    case "group":
      return t.title || "Group";
    default:
      return t.kind;
  }
}
