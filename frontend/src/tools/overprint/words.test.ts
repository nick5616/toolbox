import { describe, expect, it } from "vitest";
import { barMs, type Grid } from "./model";
import { firstLine, linesOf, msBar } from "./words";

const grid = { bpm: 120, firstMs: 500, steady: true, barsMs: [] } as unknown as Grid;
const w = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });

describe("sung lines", () => {
  it("reads bars both ways", () => {
    const loose = { bpm: 120, firstMs: 0, steady: false, barsMs: [100, 2100, 4300, 6200] } as unknown as Grid;
    for (const g of [grid, loose]) for (const bar of [-0.5, 0, 0.25, 1.5, 2.9, 5]) expect(msBar(g, barMs(g, bar))).toBeCloseTo(bar, 6);
  });
  it("ends a line at a breath, and finds the one a stretch opens with", () => {
    const lines = linesOf([w("hold", 500, 800), w("the", 850, 900), w("light", 950, 1400), w("let", 4500, 4700), w("go", 4750, 5400)], grid);
    expect(lines.map((l) => l.text)).toEqual(["hold the light", "let go"]);
    expect(firstLine(lines, 0, 8)).toBe("hold the light");
    expect(firstLine(lines, 1, 8)).toBe("let go");
    expect(firstLine(lines, 4, 8)).toBe("");
  });
});
