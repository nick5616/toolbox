import { describe, expect, it } from "vitest";
import { PATTERN_IDS, PATTERN_ROWS, patternCoverage, patternOn } from "./patterns";

/** The 8 × 8 Bayer matrix (thresholds 0..63), the source of the four tones. */
function bayer(n: number): number[][] {
  if (n === 1) return [[0]];
  const p = bayer(n / 2);
  const m = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const h = n / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < h; x++) {
      const v = p[y]![x]!;
      m[y]![x] = 4 * v;
      m[y]![x + h] = 4 * v + 2;
      m[y + h]![x] = 4 * v + 3;
      m[y + h]![x + h] = 4 * v + 1;
    }
  }
  return m;
}

describe("tone patterns", () => {
  it("has the twelve frozen patterns, each 8 rows", () => {
    expect(PATTERN_IDS).toHaveLength(12);
    for (const id of PATTERN_IDS) expect(PATTERN_ROWS[id], id).toHaveLength(8);
  });

  it("the four tones are the Bayer thresholds below 8, 16, 32 and 48", () => {
    const B = bayer(8);
    const tones = { tone12: 8, tone25: 16, tone50: 32, tone75: 48 } as const;
    for (const [id, k] of Object.entries(tones) as Array<[keyof typeof tones, number]>) {
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) expect(patternOn(id, x, y), `${id} ${x},${y}`).toBe(B[y]![x]! < k);
      expect(patternCoverage(id)).toBe(k);
    }
  });

  it("coverage: solid is full and the line and grid patterns are what they say", () => {
    expect(patternCoverage("solid")).toBe(64);
    expect(patternCoverage("hlines")).toBe(16);
    expect(patternCoverage("vlines")).toBe(16);
    expect(patternCoverage("diag")).toBe(16);
    expect(patternCoverage("diag2")).toBe(16);
    expect(patternCoverage("dots")).toBe(16);
    expect(patternCoverage("grid")).toBe(28);
    expect(patternCoverage("brick")).toBe(22);
  });

  it("is anchored to canvas coordinates: the same cell on every 8 px repeat, negatives included", () => {
    for (const id of PATTERN_IDS) {
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const on = patternOn(id, x, y);
          expect(patternOn(id, x + 8, y), id).toBe(on);
          expect(patternOn(id, x, y + 16), id).toBe(on);
          expect(patternOn(id, x + 1920, y + 1080), id).toBe(on);
          expect(patternOn(id, x - 8, y - 8), id).toBe(on);
        }
      }
    }
  });

  it("specific cells: lines, diagonals and bricks", () => {
    expect(patternOn("hlines", 3, 0)).toBe(true);
    expect(patternOn("hlines", 3, 1)).toBe(false);
    expect(patternOn("vlines", 4, 5)).toBe(true);
    expect(patternOn("vlines", 5, 5)).toBe(false);
    expect(patternOn("diag", 3, 1)).toBe(true); // x + y = 4
    expect(patternOn("diag2", 1, 1)).toBe(true); // x - y = 0
    expect(patternOn("brick", 0, 2)).toBe(true);
    expect(patternOn("brick", 4, 6)).toBe(true);
    expect(patternOn("brick", 4, 2)).toBe(false);
  });
});
