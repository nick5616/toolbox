/**
 * Flood fill (SPEC §2.4): 4-connected, scanline, deterministic.
 *
 * What stops the fill is the "sees" boundary map. Every pixel has a key made
 * of its value in each bitmap of `boundary` (and in `target`, always); the
 * region is the 4-connected set of pixels whose key equals the seed's. So with
 * `boundary = [target]` this is the classic fill of one layer, and with all
 * visible layers a line drawn on another layer is a wall (its key differs). The
 * seed's own region may be inked (filling ink A over ink A's area is allowed).
 * The ink is written into `target` only where the pattern is on.
 */
import type { InkBitmap, InkIndex, PatternId } from "../types";
import type { Rect } from "../api";
import { patternOn } from "./patterns";

export function floodFill(target: InkBitmap, boundary: readonly InkBitmap[], x: number, y: number, ink: InkIndex, pattern: PatternId): Rect | null {
  const w = target.w;
  const h = target.h;
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return null;

  const maps: InkBitmap[] = boundary.filter((b) => b !== target && b.w === w && b.h === h);
  maps.unshift(target);
  const n = maps.length;
  // Keys are base-17 numbers over at most a few layers, so they stay exact.
  const keyAt = (i: number): number => {
    let k = 0;
    for (let m = 0; m < n; m++) k = k * 17 + ((maps[m] as InkBitmap).data[i] as number);
    return k;
  };
  const seed = keyAt(y * w + x);
  const seen = new Uint8Array(w * h);
  const stack: number[] = [x, y];
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const out = target.data;

  const inRegion = (i: number): boolean => seen[i] === 0 && keyAt(i) === seed;
  const solid = pattern === "solid";

  while (stack.length > 0) {
    const cy = stack.pop() as number;
    const cx = stack.pop() as number;
    let i = cy * w + cx;
    if (!inRegion(i)) continue;
    // Walk left to the start of the span.
    let lx = cx;
    while (lx > 0 && inRegion(i - 1)) {
      lx--;
      i--;
    }
    let up = false;
    let down = false;
    for (let sx = lx; sx < w; sx++, i++) {
      if (!inRegion(i)) break;
      seen[i] = 1;
      if (solid || patternOn(pattern, sx, cy)) {
        if (out[i] !== ink) {
          out[i] = ink;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
        }
      }
      if (cy > 0) {
        const ok = inRegion(i - w);
        if (ok && !up) stack.push(sx, cy - 1);
        up = ok;
      }
      if (cy < h - 1) {
        const ok = inRegion(i + w);
        if (ok && !down) stack.push(sx, cy + 1);
        down = ok;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}
