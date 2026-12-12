/**
 * The wall's layout (SPEC Phase 27 §4.1): justified rows that keep every photo's aspect, fill the width exactly
 * and never crop; virtualisation and thumbnail tiers. Pure (no DOM).
 */

/** Gap between photos, css px. */
export const GAP = 2;
/** Thumbnail tiers (FilesService.ImageThumb maxDim); every tile of a wall uses one. */
export const TIERS = [384, 640, 960, 1280, 1600] as const;
/** Rows per screen. */
export const MIN_ROWS = 1;
export const MAX_ROWS = 12;

/** One photo in a row: `index` is its position in the list given to `justify`. */
export interface Tile {
  index: number;
  left: number;
  width: number;
}

/** A row of the wall; every tile in it has `height`. */
export interface Row {
  top: number;
  height: number;
  tiles: Tile[];
}

/** The target row height for `rows` rows on a screen `viewportH` tall: (viewportH − (rows − 1)·gap) / rows. */
export function rowHeightFor(rows: number, viewportH: number, gap = GAP): number {
  return (viewportH - (rows - 1) * gap) / rows;
}

/** Tiles for photos [from, to) at height h with rounded edges; `fill` forces the last edge to that x. */
function makeTiles(aspects: readonly number[], from: number, to: number, h: number, gap: number, fill: number | null): Tile[] {
  const tiles: Tile[] = [];
  let x = 0;
  for (let k = from; k < to; k++) {
    const left = Math.round(x);
    x += (aspects[k] as number) * h;
    const right = fill !== null && k === to - 1 ? fill : Math.round(x);
    tiles.push({ index: k, left, width: Math.max(1, right - left) });
    x += gap;
  }
  return tiles;
}

/**
 * Justified rows: fill a row until its natural width at `rowH` passes `width`, then scale it to exactly `width`
 * (rounding absorbed by the last tile). The last row stays at `rowH`, left-aligned. A photo wider than the wall
 * at `rowH` is a row by itself, scaled to fit. `aspects` are width / height (> 0).
 */
export function justify(aspects: readonly number[], width: number, rowH: number, gap = GAP): Row[] {
  const n = aspects.length;
  const rows: Row[] = [];
  if (n === 0 || !(width > 0) || !(rowH > 0)) return rows;
  let top = 0;
  let i = 0;
  while (i < n) {
    let sumA = 0; // sum of aspects in the row so far
    let count = 0;
    let end = -1; // exclusive end of a closed row, -1 = ran out of photos
    for (let j = i; j < n; j++) {
      const a = aspects[j] as number;
      const nat = (sumA + a) * rowH + count * gap;
      if (nat <= width) {
        sumA += a;
        count++;
        continue;
      }
      if (count === 0) {
        end = j + 1;
        sumA = a;
        count = 1;
      } else {
        const hBefore = (width - gap * (count - 1)) / sumA;
        const hAfter = (width - gap * count) / (sumA + a);
        if (Math.abs(hBefore - rowH) <= Math.abs(hAfter - rowH)) {
          end = j;
        } else {
          end = j + 1;
          sumA += a;
          count++;
        }
      }
      break;
    }
    if (end < 0) {
      // The last row: natural size, left-aligned.
      rows.push({ top, height: rowH, tiles: makeTiles(aspects, i, n, rowH, gap, null) });
      break;
    }
    const h = Math.max(1, (width - gap * (count - 1)) / sumA);
    rows.push({ top, height: h, tiles: makeTiles(aspects, i, end, h, gap, width) });
    top += h + gap;
    i = end;
  }
  return rows;
}

/** The wall's full height. */
export function totalHeight(rows: readonly Row[], gap = GAP): number {
  void gap;
  const last = rows[rows.length - 1];
  return last ? last.top + last.height : 0;
}

/** The rows to render: [first, end) of rows within the viewport ± `overscanScreens` screens. */
export function visibleRange(rows: readonly Row[], scrollTop: number, viewportH: number, overscanScreens = 1.5): [number, number] {
  const n = rows.length;
  if (n === 0) return [0, 0];
  const lo = scrollTop - overscanScreens * viewportH;
  const hi = scrollTop + viewportH + overscanScreens * viewportH;
  // First row whose bottom is below lo.
  let a = 0;
  let b = n;
  while (a < b) {
    const m = (a + b) >> 1;
    const r = rows[m] as Row;
    if (r.top + r.height > lo) b = m;
    else a = m + 1;
  }
  const first = a;
  // First row that starts at or after hi.
  b = n;
  while (a < b) {
    const m = (a + b) >> 1;
    if ((rows[m] as Row).top >= hi) b = m;
    else a = m + 1;
  }
  return [first, Math.max(first, a)];
}

/** The row holding list position `index` (-1 if none). */
export function rowOf(rows: readonly Row[], index: number): number {
  let a = 0;
  let b = rows.length - 1;
  let found = -1;
  while (a <= b) {
    const m = (a + b) >> 1;
    const t = (rows[m] as Row).tiles[0];
    if (t && t.index <= index) {
      found = m;
      a = m + 1;
    } else b = m - 1;
  }
  if (found < 0) return -1;
  const tiles = (rows[found] as Row).tiles;
  const last = tiles[tiles.length - 1];
  return last && index <= last.index ? found : -1;
}

/** The smallest tier ≥ longSide × dpr (the largest tier if none). */
export function tierFor(longSideCss: number, dpr: number): number {
  const need = longSideCss * dpr;
  for (const t of TIERS) if (t >= need) return t;
  return TIERS[TIERS.length - 1] as number;
}

/** The scrollTop for `newRows` that keeps the photo at the centre of the screen (in `oldRows`) at the same screen spot. */
export function anchorAfterResize(oldRows: readonly Row[], newRows: readonly Row[], scrollTop: number, viewportH: number): number {
  const clamp = (v: number) => Math.min(Math.max(0, v), Math.max(0, totalHeight(newRows) - viewportH));
  if (oldRows.length === 0 || newRows.length === 0) return clamp(scrollTop);
  const y = scrollTop + viewportH / 2;
  let a = 0;
  let b = oldRows.length - 1;
  let ri = 0;
  while (a <= b) {
    const m = (a + b) >> 1;
    if ((oldRows[m] as Row).top <= y) {
      ri = m;
      a = m + 1;
    } else b = m - 1;
  }
  const row = oldRows[ri] as Row;
  const first = row.tiles[0];
  const last = row.tiles[row.tiles.length - 1];
  if (!first || !last) return clamp(scrollTop);
  const cx = (first.left + last.left + last.width) / 2;
  let best = first;
  let bestD = Infinity;
  for (const t of row.tiles) {
    const d = Math.abs(t.left + t.width / 2 - cx);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  const offset = row.top + row.height / 2 - scrollTop;
  const ni = rowOf(newRows, best.index);
  if (ni < 0) return clamp(scrollTop);
  const nr = newRows[ni] as Row;
  return clamp(nr.top + nr.height / 2 - offset);
}
