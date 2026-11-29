/**
 * Selections (SPEC §2.4): lift a rectangle or lasso out of a bitmap, move,
 * scale, rotate and flip it, and stamp it back. Everything is integer or
 * nearest neighbour with inverse mapping, so results are exact and repeatable.
 *
 * A selection's `bmp` holds the lifted pixels (0 = transparent, and stamping
 * only writes non-zero ones); `mask` marks the original area (lasso or rect)
 * and is transformed along with the pixels. A lasso is tested at pixel centres
 * with the even-odd rule.
 */
import type { InkBitmap } from "../types";
import type { CreateSelectOps, Point, Rect, Selection } from "../api";
import { clipRect } from "./raster";

function pointInPolygon(poly: readonly Point[], px: number, py: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Point;
    const b = poly[j] as Point;
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function isRect(area: Rect | readonly Point[]): area is Rect {
  return !Array.isArray(area);
}

function blank(w: number, h: number): Selection {
  return { bmp: { w, h, data: new Uint8Array(w * h) }, x: 0, y: 0, mask: new Uint8Array(w * h) };
}

/** Lifts pixels inside `area` out of bmp (cleared from it unless `copy`). Null when the area holds no pixels of the bitmap. */
function lift(bmp: InkBitmap, area: Rect | readonly Point[], copy: boolean): Selection | null {
  let box: Rect;
  let poly: readonly Point[] | null = null;
  if (isRect(area)) {
    box = clipRect({ x: Math.floor(area.x), y: Math.floor(area.y), w: Math.floor(area.w), h: Math.floor(area.h) }, bmp.w, bmp.h);
  } else {
    if (area.length < 3) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of area) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    box = clipRect({ x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1) - Math.floor(x0), h: Math.ceil(y1) - Math.floor(y0) }, bmp.w, bmp.h);
    poly = area;
  }
  if (box.w === 0) return null;
  const sel = blank(box.w, box.h);
  sel.x = box.x;
  sel.y = box.y;
  let any = false;
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      if (poly && !pointInPolygon(poly, box.x + x + 0.5, box.y + y + 0.5)) continue;
      const si = (box.y + y) * bmp.w + box.x + x;
      const di = y * box.w + x;
      sel.mask[di] = 1;
      any = true;
      sel.bmp.data[di] = bmp.data[si] as number;
      if (!copy) bmp.data[si] = 0;
    }
  }
  return any ? sel : null;
}

/** Writes the non-zero pixels of the selection into bmp at its position. Returns the dirty rect (w = 0 if none). */
function stamp(bmp: InkBitmap, sel: Selection): Rect {
  const r = clipRect({ x: sel.x, y: sel.y, w: sel.bmp.w, h: sel.bmp.h }, bmp.w, bmp.h);
  if (r.w === 0) return r;
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const v = sel.bmp.data[(y - sel.y) * sel.bmp.w + (x - sel.x)] as number;
      if (v !== 0) bmp.data[y * bmp.w + x] = v;
    }
  }
  return r;
}

function flip(sel: Selection, axis: "h" | "v"): Selection {
  const { w, h } = sel.bmp;
  const out = blank(w, h);
  out.x = sel.x;
  out.y = sel.y;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (axis === "h" ? y * w + (w - 1 - x) : (h - 1 - y) * w + x) as number;
      const di = y * w + x;
      out.bmp.data[di] = sel.bmp.data[si] as number;
      out.mask[di] = sel.mask[si] as number;
    }
  }
  return out;
}

/** Nearest-neighbour scale; a negative factor also flips. The top-left corner stays put (flipped sides grow right/down). */
function scale(sel: Selection, sx: number, sy: number): Selection {
  const { w, h } = sel.bmp;
  const dw = Math.max(1, Math.round(w * Math.abs(sx)));
  const dh = Math.max(1, Math.round(h * Math.abs(sy)));
  const out = blank(dw, dh);
  out.x = sel.x;
  out.y = sel.y;
  for (let y = 0; y < dh; y++) {
    let srcY = Math.min(h - 1, Math.floor((y * h) / dh));
    if (sy < 0) srcY = h - 1 - srcY;
    for (let x = 0; x < dw; x++) {
      let srcX = Math.min(w - 1, Math.floor((x * w) / dw));
      if (sx < 0) srcX = w - 1 - srcX;
      out.bmp.data[y * dw + x] = sel.bmp.data[srcY * w + srcX] as number;
      out.mask[y * dw + x] = sel.mask[srcY * w + srcX] as number;
    }
  }
  return out;
}

/** Rotates clockwise (screen coordinates) around the selection's centre. */
function rotate(sel: Selection, degrees: number): Selection {
  const { w, h } = sel.bmp;
  const deg = ((degrees % 360) + 360) % 360;
  const cx = sel.x + w / 2;
  const cy = sel.y + h / 2;
  if (deg === 0) return { bmp: { w, h, data: sel.bmp.data.slice() }, x: sel.x, y: sel.y, mask: sel.mask.slice() };
  if (deg === 90 || deg === 180 || deg === 270) {
    const dw = deg === 180 ? w : h;
    const dh = deg === 180 ? h : w;
    const out = blank(dw, dh);
    out.x = Math.round(cx - dw / 2);
    out.y = Math.round(cy - dh / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let dx: number;
        let dy: number;
        if (deg === 90) {
          dx = h - 1 - y;
          dy = x;
        } else if (deg === 180) {
          dx = w - 1 - x;
          dy = h - 1 - y;
        } else {
          dx = y;
          dy = w - 1 - x;
        }
        out.bmp.data[dy * dw + dx] = sel.bmp.data[y * w + x] as number;
        out.mask[dy * dw + dx] = sel.mask[y * w + x] as number;
      }
    }
    return out;
  }
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dw = Math.max(1, Math.ceil(Math.abs(w * cos) + Math.abs(h * sin) - 1e-9));
  const dh = Math.max(1, Math.ceil(Math.abs(w * sin) + Math.abs(h * cos) - 1e-9));
  const out = blank(dw, dh);
  out.x = Math.round(cx - dw / 2);
  out.y = Math.round(cy - dh / 2);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      // Destination pixel centre relative to the centre, rotated back into the source.
      const rx = x + 0.5 - dw / 2;
      const ry = y + 0.5 - dh / 2;
      const sx = Math.floor(rx * cos + ry * sin + w / 2);
      const sy = Math.floor(-rx * sin + ry * cos + h / 2);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      out.bmp.data[y * dw + x] = sel.bmp.data[sy * w + sx] as number;
      out.mask[y * dw + x] = sel.mask[sy * w + sx] as number;
    }
  }
  return out;
}

/** `selectOps` (SPEC api.ts). */
export const selectOps: CreateSelectOps = () => ({ lift, stamp, scale, rotate, flip });

/**
 * Pastes a selection onto several bitmaps (a range of frames). Returns one
 * dirty rect per bitmap, in order (w = 0 where nothing was written).
 */
export function pasteOnRange(bitmaps: readonly InkBitmap[], sel: Selection): Rect[] {
  return bitmaps.map((b) => stamp(b, sel));
}
