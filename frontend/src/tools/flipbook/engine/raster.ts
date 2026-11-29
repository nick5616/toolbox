/**
 * Stand-in ink rasteriser (Phase 22 F4). The real engine (F1, `flipbook/ink/`)
 * replaces it through `../engine.ts`; this keeps the studio working and
 * testable until then. Same signatures as `flipbook/api.ts`.
 */
import { patternOn } from "@/flipbook/ink/patterns";
import type { DrawSegment, FloodFill, InkMode, Point, ReadRect, Rect, SelectOps, Selection, WriteRect } from "@/flipbook/api";
import type { InkBitmap, InkIndex, PatternId, Tip } from "@/flipbook/types";

const EMPTY: Rect = { x: 0, y: 0, w: 0, h: 0 };

function clip(r: Rect, w: number, h: number): Rect {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(w, r.x + r.w);
  const y1 = Math.min(h, r.y + r.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : EMPTY;
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || a.w === 0) return b && b.w > 0 ? b : null;
  if (!b || b.w === 0) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function stampTip(bmp: InkBitmap, cx: number, cy: number, size: number, shape: Tip["shape"], pattern: PatternId, value: number): Rect {
  const x0 = cx - Math.floor(size / 2);
  const y0 = cy - Math.floor(size / 2);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    const py = y0 + y;
    if (py < 0 || py >= bmp.h) continue;
    for (let x = 0; x < size; x++) {
      const px = x0 + x;
      if (px < 0 || px >= bmp.w) continue;
      if (shape === "round" && size > 2) {
        const dx = x + 0.5 - r;
        const dy = y + 0.5 - r;
        if (dx * dx + dy * dy > r * r) continue;
      }
      if (!patternOn(pattern, px, py)) continue;
      bmp.data[py * bmp.w + px] = value;
    }
  }
  return clip({ x: x0, y: y0, w: size, h: size }, bmp.w, bmp.h);
}

export const drawSegment: DrawSegment = (bmp, from, to, tip, ink, mode: InkMode) => {
  const value = mode === "eraser" ? 0 : ink;
  const pr = (p: Point) => (tip.pressure ? Math.max(0, Math.min(1, p.pressure ?? 1)) : 1);
  const sizeAt = (t: number) => {
    const p = pr(from) + (pr(to) - pr(from)) * t;
    return tip.pressure ? Math.max(1, Math.round(1 + (tip.size - 1) * p)) : tip.size;
  };
  const x0 = Math.floor(from.x);
  const y0 = Math.floor(from.y);
  const x1 = Math.floor(to.x);
  const y1 = Math.floor(to.y);
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  let dirty: Rect | null = null;
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 1 : i / n;
    const cx = Math.round(x0 + (x1 - x0) * t);
    const cy = Math.round(y0 + (y1 - y0) * t);
    dirty = unionRect(dirty, stampTip(bmp, cx, cy, sizeAt(t), tip.shape, tip.pattern, value));
  }
  return dirty ?? EMPTY;
};

export const readRect: ReadRect = (bmp, r) => {
  const out = new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) {
    const sy = r.y + y;
    for (let x = 0; x < r.w; x++) {
      const sx = r.x + x;
      if (sx >= 0 && sx < bmp.w && sy >= 0 && sy < bmp.h) out[y * r.w + x] = bmp.data[sy * bmp.w + sx] as number;
    }
  }
  return out;
};

export const writeRect: WriteRect = (bmp, r, bytes) => {
  for (let y = 0; y < r.h; y++) {
    const dy = r.y + y;
    if (dy < 0 || dy >= bmp.h) continue;
    for (let x = 0; x < r.w; x++) {
      const dx = r.x + x;
      if (dx < 0 || dx >= bmp.w) continue;
      bmp.data[dy * bmp.w + dx] = bytes[y * r.w + x] as number;
    }
  }
};

export const floodFill: FloodFill = (target, boundary, x, y, ink: InkIndex, pattern) => {
  const { w, h } = target;
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const seed = target.data[y * w + x] as number;
  const walls = boundary.filter((b) => b !== target && b.w === w && b.h === h);
  const passable = (i: number): boolean => {
    if ((target.data[i] as number) !== seed) return false;
    for (const b of walls) if ((b.data[i] as number) !== 0) return false;
    return true;
  };
  if (seed === ink || !passable(y * w + x)) return null;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [y * w + x];
  seen[y * w + x] = 1;
  const hit: number[] = [];
  while (stack.length) {
    const i = stack.pop() as number;
    hit.push(i);
    const px = i % w;
    const py = (i - px) / w;
    const next = [px > 0 ? i - 1 : -1, px < w - 1 ? i + 1 : -1, py > 0 ? i - w : -1, py < h - 1 ? i + w : -1];
    for (const j of next) {
      if (j < 0 || seen[j]) continue;
      seen[j] = 1;
      if (passable(j)) stack.push(j);
    }
  }
  let rect: Rect | null = null;
  for (const i of hit) {
    const px = i % w;
    const py = (i - px) / w;
    if (!patternOn(pattern, px, py)) continue;
    target.data[i] = ink;
    rect = unionRect(rect, { x: px, y: py, w: 1, h: 1 });
  }
  return rect;
};

function inPolygon(poly: readonly Point[], px: number, py: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Point;
    const b = poly[j] as Point;
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function blank(w: number, h: number, x: number, y: number): Selection {
  return { bmp: { w, h, data: new Uint8Array(w * h) }, x, y, mask: new Uint8Array(w * h) };
}

export function createSelectOps(): SelectOps {
  return {
    lift(bmp, area, copy) {
      let box: Rect;
      const poly = Array.isArray(area) ? (area as readonly Point[]) : null;
      if (poly) {
        if (poly.length < 3) return null;
        const xs = poly.map((p) => p.x);
        const ys = poly.map((p) => p.y);
        const x0 = Math.floor(Math.min(...xs));
        const y0 = Math.floor(Math.min(...ys));
        box = { x: x0, y: y0, w: Math.ceil(Math.max(...xs)) - x0 + 1, h: Math.ceil(Math.max(...ys)) - y0 + 1 };
      } else box = area as Rect;
      box = clip(box, bmp.w, bmp.h);
      if (box.w === 0) return null;
      const sel = blank(box.w, box.h, box.x, box.y);
      for (let y = 0; y < box.h; y++) {
        for (let x = 0; x < box.w; x++) {
          const ax = box.x + x;
          const ay = box.y + y;
          if (poly && !inPolygon(poly, ax + 0.5, ay + 0.5)) continue;
          const i = ay * bmp.w + ax;
          sel.mask[y * box.w + x] = 1;
          sel.bmp.data[y * box.w + x] = bmp.data[i] as number;
          if (!copy) bmp.data[i] = 0;
        }
      }
      return sel;
    },
    stamp(bmp, sel) {
      for (let y = 0; y < sel.bmp.h; y++) {
        for (let x = 0; x < sel.bmp.w; x++) {
          const v = sel.bmp.data[y * sel.bmp.w + x] as number;
          const dx = sel.x + x;
          const dy = sel.y + y;
          if (v === 0 || dx < 0 || dy < 0 || dx >= bmp.w || dy >= bmp.h) continue;
          bmp.data[dy * bmp.w + dx] = v;
        }
      }
      return clip({ x: sel.x, y: sel.y, w: sel.bmp.w, h: sel.bmp.h }, bmp.w, bmp.h);
    },
    scale(sel, sx, sy) {
      const w = Math.max(1, Math.round(sel.bmp.w * Math.abs(sx)));
      const h = Math.max(1, Math.round(sel.bmp.h * Math.abs(sy)));
      const out = blank(w, h, sel.x, sel.y);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const srcX = Math.min(sel.bmp.w - 1, Math.floor(x / Math.abs(sx)));
          const srcY = Math.min(sel.bmp.h - 1, Math.floor(y / Math.abs(sy)));
          out.bmp.data[y * w + x] = sel.bmp.data[srcY * sel.bmp.w + srcX] as number;
          out.mask[y * w + x] = sel.mask[srcY * sel.bmp.w + srcX] as number;
        }
      }
      return out;
    },
    rotate(sel, degrees) {
      const d = ((Math.round(degrees) % 360) + 360) % 360;
      const { w, h } = sel.bmp;
      if (d % 90 === 0) {
        const turns = d / 90;
        if (turns === 0) return sel;
        const swap = turns % 2 === 1;
        const nw = swap ? h : w;
        const nh = swap ? w : h;
        const out = blank(nw, nh, sel.x, sel.y);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            let nx: number;
            let ny: number;
            if (turns === 1) [nx, ny] = [h - 1 - y, x];
            else if (turns === 2) [nx, ny] = [w - 1 - x, h - 1 - y];
            else [nx, ny] = [y, w - 1 - x];
            out.bmp.data[ny * nw + nx] = sel.bmp.data[y * w + x] as number;
            out.mask[ny * nw + nx] = sel.mask[y * w + x] as number;
          }
        }
        return out;
      }
      const rad = (d * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const nw = Math.ceil(Math.abs(w * cos) + Math.abs(h * sin));
      const nh = Math.ceil(Math.abs(w * sin) + Math.abs(h * cos));
      const out = blank(nw, nh, sel.x + Math.round((w - nw) / 2), sel.y + Math.round((h - nh) / 2));
      for (let y = 0; y < nh; y++) {
        for (let x = 0; x < nw; x++) {
          const dx = x + 0.5 - nw / 2;
          const dy = y + 0.5 - nh / 2;
          const sx = Math.floor(dx * cos + dy * sin + w / 2);
          const sy = Math.floor(-dx * sin + dy * cos + h / 2);
          if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
          out.bmp.data[y * nw + x] = sel.bmp.data[sy * w + sx] as number;
          out.mask[y * nw + x] = sel.mask[sy * w + sx] as number;
        }
      }
      return out;
    },
    flip(sel, axis) {
      const { w, h } = sel.bmp;
      const out = blank(w, h, sel.x, sel.y);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const nx = axis === "h" ? w - 1 - x : x;
          const ny = axis === "v" ? h - 1 - y : y;
          out.bmp.data[ny * w + nx] = sel.bmp.data[y * w + x] as number;
          out.mask[ny * w + nx] = sel.mask[y * w + x] as number;
        }
      }
      return out;
    },
  };
}
