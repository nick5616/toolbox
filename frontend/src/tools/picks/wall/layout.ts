/**
 * The wall's layout (SPEC Phase 27 §4.1): justified rows that keep every photo's aspect, fill the width exactly
 * and never crop; virtualisation and thumbnail tiers. Pure (no DOM). FROZEN signatures (W0); W2 builds the bodies.
 */

/** Gap between photos, css px. */
export const GAP = 2;
/** Thumbnail tiers (FilesService.ImageThumb maxDim); every tile of a wall uses one. */
export const TIERS = [384, 640, 960, 1280, 1600] as const;
/** Rows per screen. */
export const MIN_ROWS = 1;
export const MAX_ROWS = 8;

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
  void rows; void viewportH; void gap;
  throw new Error("W2: rowHeightFor not built");
}

/**
 * Justified rows: fill a row until its natural width at `rowH` passes `width`, then scale it to exactly `width`
 * (rounding absorbed by the last tile). The last row stays at `rowH`, left-aligned. A photo wider than the wall
 * at `rowH` is a row by itself, scaled to fit. `aspects` are width / height (> 0).
 */
export function justify(aspects: readonly number[], width: number, rowH: number, gap = GAP): Row[] {
  void aspects; void width; void rowH; void gap;
  throw new Error("W2: justify not built");
}

/** The wall's full height. */
export function totalHeight(rows: readonly Row[], gap = GAP): number {
  void rows; void gap;
  throw new Error("W2: totalHeight not built");
}

/** The rows to render: [first, end) of rows within the viewport ± `overscanScreens` screens. */
export function visibleRange(rows: readonly Row[], scrollTop: number, viewportH: number, overscanScreens = 1.5): [number, number] {
  void rows; void scrollTop; void viewportH; void overscanScreens;
  throw new Error("W2: visibleRange not built");
}

/** The row holding list position `index` (-1 if none). */
export function rowOf(rows: readonly Row[], index: number): number {
  void rows; void index;
  throw new Error("W2: rowOf not built");
}

/** The smallest tier ≥ longSide × dpr (the largest tier if none). */
export function tierFor(longSideCss: number, dpr: number): number {
  void longSideCss; void dpr;
  throw new Error("W2: tierFor not built");
}

/** The scrollTop for `newRows` that keeps the photo at the centre of the screen (in `oldRows`) at the same screen spot. */
export function anchorAfterResize(oldRows: readonly Row[], newRows: readonly Row[], scrollTop: number, viewportH: number): number {
  void oldRows; void newRows; void scrollTop; void viewportH;
  throw new Error("W2: anchorAfterResize not built");
}
