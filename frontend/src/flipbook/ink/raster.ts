/**
 * The ink rasteriser (SPEC §2.4): integer, deterministic, no clocks or RNG.
 *
 * - A round tip of size d covers offsets (i, j) in 0..d-1 with
 *   `(i + 0.5 - d/2)^2 + (j + 0.5 - d/2)^2 <= (d/2)^2`; a square tip covers all.
 * - The tip's top-left is `floor(x - d/2 + 0.5)`.
 * - A segment is stamped at every step of a DDA over `max(|dx|, |dy|)` steps
 *   (rounded up for fractional coordinates; a zero-length segment stamps once).
 * - Patterns are anchored to canvas coordinates (`x & 7`, `y & 7`); "off" bits
 *   leave the pixel alone (pen) or aren't erased (eraser).
 */
import type { InkBitmap, InkIndex, Tip } from "../types";
import type { InkMode, Point, Rect } from "../api";
import { patternOn } from "./patterns";

const NONE: Rect = { x: 0, y: 0, w: 0, h: 0 };

/** An empty bitmap. */
export function newBitmap(w: number, h: number): InkBitmap {
  return { w, h, data: new Uint8Array(w * h) };
}

const tipCache = new Map<string, Uint8Array>();

/** The covered cells of a tip as a d × d mask (cached). */
export function tipMask(size: number, shape: "round" | "square"): Uint8Array {
  const d = Math.max(1, Math.floor(size));
  const key = `${shape}${d}`;
  const hit = tipCache.get(key);
  if (hit) return hit;
  const m = new Uint8Array(d * d);
  const r2 = (d / 2) * (d / 2);
  for (let j = 0; j < d; j++) {
    for (let i = 0; i < d; i++) {
      const dx = i + 0.5 - d / 2;
      const dy = j + 0.5 - d / 2;
      if (shape === "square" || dx * dx + dy * dy <= r2) m[j * d + i] = 1;
    }
  }
  tipCache.set(key, m);
  return m;
}

const spanCache = new Map<string, Uint8Array>();

/** Per row of a tip, the covered columns [start, end) as start,end pairs (every tip row is one run). */
function tipSpans(size: number, shape: "round" | "square"): Uint8Array {
  const key = `${shape}${size}`;
  const hit = spanCache.get(key);
  if (hit) return hit;
  const m = tipMask(size, shape);
  const out = new Uint8Array(size * 2);
  for (let j = 0; j < size; j++) {
    let s = size;
    let e = 0;
    for (let i = 0; i < size; i++) {
      if (m[j * size + i]) {
        if (i < s) s = i;
        e = i + 1;
      }
    }
    out[j * 2] = s;
    out[j * 2 + 1] = Math.max(e, s);
  }
  spanCache.set(key, out);
  return out;
}

/** The size a pen draws at: pressure scales between 1 and the tip size. */
export function effectiveSize(tip: Tip, pressure: number | undefined): number {
  const max = Math.max(1, Math.floor(tip.size));
  if (!tip.pressure || pressure === undefined) return max;
  const p = Math.max(0, Math.min(1, pressure));
  return Math.max(1, Math.min(max, Math.round(1 + (max - 1) * p)));
}

/** Stamps one tip of size d with its top-left at (ox, oy); returns the clipped rect (w = 0 if none). */
function stampAt(bmp: InkBitmap, ox: number, oy: number, d: number, tip: Tip, value: number): Rect {
  const x0 = Math.max(0, ox);
  const y0 = Math.max(0, oy);
  const x1 = Math.min(bmp.w, ox + d);
  const y1 = Math.min(bmp.h, oy + d);
  if (x1 <= x0 || y1 <= y0) return NONE;
  const spans = tipSpans(d, tip.shape);
  const solid = tip.pattern === "solid";
  for (let y = y0; y < y1; y++) {
    const r = (y - oy) * 2;
    const xs = Math.max(x0, ox + (spans[r] as number));
    const xe = Math.min(x1, ox + (spans[r + 1] as number));
    if (xe <= xs) continue;
    const brow = y * bmp.w;
    if (solid) {
      bmp.data.fill(value, brow + xs, brow + xe);
    } else {
      for (let x = xs; x < xe; x++) if (patternOn(tip.pattern, x, y)) bmp.data[brow + x] = value;
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionRect(a: Rect, b: Rect): Rect {
  if (a.w === 0) return b;
  if (b.w === 0) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function clipRect(r: Rect, w: number, h: number): Rect {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(w, r.x + r.w);
  const y1 = Math.min(h, r.y + r.h);
  if (x1 <= x0 || y1 <= y0) return NONE;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function segment(bmp: InkBitmap, from: Point, to: Point, tip: Tip, ink: InkIndex, mode: InkMode, usePressure: boolean): Rect {
  const value = mode === "eraser" ? 0 : ink;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)));
  const p0 = usePressure ? from.pressure : undefined;
  const p1 = usePressure ? to.pressure : undefined;
  let dirty = NONE;
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    const x = from.x + dx * t;
    const y = from.y + dy * t;
    let pr: number | undefined;
    if (p0 !== undefined || p1 !== undefined) pr = (p0 ?? 1) + ((p1 ?? 1) - (p0 ?? 1)) * t;
    const d = effectiveSize(tip, pr);
    dirty = unionRect(dirty, stampAt(bmp, Math.floor(x - d / 2 + 0.5), Math.floor(y - d / 2 + 0.5), d, tip, value));
  }
  return dirty;
}

/** Stamps the tip along from → to (SPEC §2.4). Returns the dirty rect clipped to the bitmap (w = 0 if none). */
export function drawSegment(bmp: InkBitmap, from: Point, to: Point, tip: Tip, ink: InkIndex, mode: InkMode): Rect {
  return segment(bmp, from, to, tip, ink, mode, true);
}

/**
 * A rect (unclipped) that surely contains everything `drawSegment` / `drawLine`
 * from → to can touch: call it before drawing to save the "before" pixels.
 */
export function segmentBounds(from: Point, to: Point, tip: Tip): Rect {
  const d = Math.max(1, Math.floor(tip.size));
  const x0 = Math.floor(Math.min(from.x, to.x) - d / 2 + 0.5) - 1;
  const y0 = Math.floor(Math.min(from.y, to.y) - d / 2 + 0.5) - 1;
  const x1 = Math.ceil(Math.max(from.x, to.x) + d / 2 + 0.5) + 1;
  const y1 = Math.ceil(Math.max(from.y, to.y) + d / 2 + 0.5) + 1;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The line tool: like a segment at full size (pressure ignored). */
export function drawLine(bmp: InkBitmap, from: Point, to: Point, tip: Tip, ink: InkIndex, mode: InkMode = "pen"): Rect {
  return segment(bmp, from, to, tip, ink, mode, false);
}

/** Snaps `to` so the line from `from` runs at a multiple of 15 degrees (Shift), keeping its length. */
export function snapAngle(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: to.x, y: to.y };
  const step = Math.PI / 12;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: Math.round(from.x + Math.cos(a) * len), y: Math.round(from.y + Math.sin(a) * len) };
}

/** Copies the bytes of r out of bmp, row-major (cells outside the bitmap read as 0). */
export function readRect(bmp: InkBitmap, r: Rect): Uint8Array {
  const out = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) {
    const sy = r.y + y;
    if (sy < 0 || sy >= bmp.h) continue;
    for (let x = 0; x < r.w; x++) {
      const sx = r.x + x;
      if (sx < 0 || sx >= bmp.w) continue;
      out[y * r.w + x] = bmp.data[sy * bmp.w + sx] as number;
    }
  }
  return out;
}

/** Writes bytes (r.w × r.h) into bmp; cells outside the bitmap are skipped. */
export function writeRect(bmp: InkBitmap, r: Rect, bytes: Uint8Array): void {
  for (let y = 0; y < r.h; y++) {
    const dy = r.y + y;
    if (dy < 0 || dy >= bmp.h) continue;
    for (let x = 0; x < r.w; x++) {
      const dx = r.x + x;
      if (dx < 0 || dx >= bmp.w) continue;
      bmp.data[dy * bmp.w + dx] = bytes[y * r.w + x] as number;
    }
  }
}
