/**
 * Tone patterns (SPEC §2.4): twelve frozen 8 × 8 bit masks anchored to canvas
 * coordinates (`x & 7`, `y & 7`), so tones line up from frame to frame and
 * never shimmer. Row `y` is one byte; bit `x` (least significant = column 0)
 * is set where the pattern is "on". A pen paints only "on" pixels; an eraser
 * erases only "on" pixels ("off" bits leave the pixel untouched).
 *
 * The four tones are the 8 × 8 Bayer thresholds below 8, 16, 32 and 48 (12.5,
 * 25, 50 and 75 percent). These literals are frozen: changing one changes every
 * saved drawing's tones.
 */
import type { PatternId } from "../types";

export const PATTERN_IDS: readonly PatternId[] = ["solid", "tone12", "tone25", "tone50", "tone75", "hlines", "vlines", "diag", "diag2", "dots", "grid", "brick"];

export const PATTERN_ROWS: Readonly<Record<PatternId, readonly number[]>> = {
  solid: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
  tone12: [0x11, 0x00, 0x44, 0x00, 0x11, 0x00, 0x44, 0x00],
  tone25: [0x55, 0x00, 0x55, 0x00, 0x55, 0x00, 0x55, 0x00],
  tone50: [0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa],
  tone75: [0xff, 0xaa, 0xff, 0xaa, 0xff, 0xaa, 0xff, 0xaa],
  hlines: [0xff, 0x00, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00],
  vlines: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11],
  diag: [0x11, 0x88, 0x44, 0x22, 0x11, 0x88, 0x44, 0x22],
  diag2: [0x11, 0x22, 0x44, 0x88, 0x11, 0x22, 0x44, 0x88],
  dots: [0x33, 0x33, 0x00, 0x00, 0x33, 0x33, 0x00, 0x00],
  grid: [0xff, 0x11, 0x11, 0x11, 0xff, 0x11, 0x11, 0x11],
  brick: [0xff, 0x01, 0x01, 0x01, 0xff, 0x10, 0x10, 0x10],
};

/** Whether the pattern is "on" at canvas pixel (x, y) (any integers, negatives included). */
export function patternOn(id: PatternId, x: number, y: number): boolean {
  const row = PATTERN_ROWS[id][y & 7] as number;
  return ((row >> (x & 7)) & 1) === 1;
}

/** How many of the 64 cells are "on". */
export function patternCoverage(id: PatternId): number {
  let n = 0;
  for (const row of PATTERN_ROWS[id]) for (let x = 0; x < 8; x++) n += (row >> x) & 1;
  return n;
}
