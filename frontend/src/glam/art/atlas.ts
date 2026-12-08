/**
 * Sticker atlases (SPEC §5.5): 512 px per item, packed in a grid, rasterised once per distinct set of (id, colours)
 * and cached per page by the passes. The layout maths is pure and tested; `rasterizeStickerAtlas` needs an
 * OffscreenCanvas (workers and the page have one).
 */
import { stickerArt } from "./stickers";

/** One atlas tile, in pixels, and the empty border around the art inside it (so mipmaps don't bleed). */
export const TILE = 512;
export const PAD = 16;
/** The art's own size inside a tile. */
export const ART_SIZE = TILE - PAD * 2;

export interface AtlasLayout {
  cols: number;
  rows: number;
  width: number;
  height: number;
  tile: number;
  count: number;
}

/** A grid of `count` tiles at most `maxWidth` wide (power-of-two friendly sizes). */
export function atlasLayout(count: number, tile = TILE, maxWidth = 2048): AtlasLayout {
  const n = Math.max(1, Math.floor(count));
  const maxCols = Math.max(1, Math.floor(maxWidth / tile));
  const cols = Math.min(n, maxCols);
  const rows = Math.ceil(n / cols);
  return { cols, rows, width: cols * tile, height: rows * tile, tile, count: n };
}

/** The texture rectangle of tile `i` as u0, v0, u1, v1 (v0 = the top row; upload without flipping). */
export function tileUV(l: AtlasLayout, i: number): [number, number, number, number] {
  const c = i % l.cols, r = Math.floor(i / l.cols);
  return [(c * l.tile) / l.width, (r * l.tile) / l.height, ((c + 1) * l.tile) / l.width, ((r + 1) * l.tile) / l.height];
}

export interface AtlasEntry {
  id: string;
  colors: readonly string[];
}

/** The cache key of an entry: the art id and the colours it is drawn with. */
export function atlasKey(e: AtlasEntry): string {
  return `${e.id}|${e.colors.join(",")}`;
}

/** The distinct entries of a list, in first-seen order, and each input's index into them. */
export function uniqueEntries(list: readonly AtlasEntry[]): { entries: AtlasEntry[]; index: number[] } {
  const seen = new Map<string, number>();
  const entries: AtlasEntry[] = [];
  const index = list.map((e) => {
    const k = atlasKey(e);
    let i = seen.get(k);
    if (i === undefined) {
      i = entries.length;
      seen.set(k, i);
      entries.push(e);
    }
    return i;
  });
  return { entries, index };
}

/** Draws every entry into one canvas laid out by `atlasLayout`. Missing art leaves an empty tile. */
export function rasterizeStickerAtlas(entries: readonly AtlasEntry[], seed = 1): { canvas: OffscreenCanvas; layout: AtlasLayout } {
  const layout = atlasLayout(entries.length);
  const canvas = new OffscreenCanvas(layout.width, layout.height);
  const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  entries.forEach((e, i) => {
    const art = stickerArt(e.id);
    if (!art) return;
    const x = (i % layout.cols) * layout.tile + PAD, y = Math.floor(i / layout.cols) * layout.tile + PAD;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(-PAD, -PAD, TILE, TILE);
    ctx.clip();
    art.draw(ctx, ART_SIZE, e.colors, seed);
    ctx.restore();
  });
  return { canvas, layout };
}
