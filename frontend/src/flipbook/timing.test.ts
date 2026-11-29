import { describe, expect, it } from "vitest";
import vectors from "../../../core/testdata/flipbook-timing.json";
import { cueTimesMs, frameAtMs, frameStartsMs, gifDelaysCs, mp4Rate, outputFramesPerTick, totalMs, totalTicks } from "./timing";

describe("timing vectors (shared with Go)", () => {
  expect(vectors.cases.length).toBeGreaterThanOrEqual(8);
  it.each(vectors.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(frameStartsMs(c.holds, c.fps)).toEqual(c.startsMs);
    expect(totalMs(c.holds, c.fps)).toBe(c.totalMs);
    expect(totalTicks(c.holds)).toBe(c.totalTicks);
    expect(mp4Rate(c.fps)).toBe(c.mp4Rate);
    expect(outputFramesPerTick(c.fps)).toBe(c.outFramesPerTick);
    expect(gifDelaysCs(c.holds, c.fps)).toEqual(c.gifDelaysCs);
    for (const p of c.probes) expect(frameAtMs(c.holds, c.fps, p.ms), `at ${p.ms} ms`).toBe(p.frame);
    expect(cueTimesMs(c.holds, c.fps, c.cueFrames, c.loops)).toEqual(c.cueMsLooped);
    expect(totalMs(c.holds, c.fps) * c.loops).toBe(c.loopedTotalMs);
    expect(c.gifSumCs * 10 - c.totalMs).toBe(c.gifDriftMs);
  });
});

describe("timing rules", () => {
  it("MP4 rate is the smallest multiple of fps that is at least 24", () => {
    const want: Record<number, number> = { 1: 24, 2: 24, 3: 24, 4: 24, 6: 24, 8: 24, 12: 24, 15: 30, 24: 24, 30: 30 };
    for (const [fps, rate] of Object.entries(want)) expect(mp4Rate(Number(fps))).toBe(rate);
  });

  it("GIF delays use cumulative rounding and never go under 2 cs", () => {
    expect(gifDelaysCs([1, 1, 1, 1], 8)).toEqual([13, 12, 13, 12]);
    expect(gifDelaysCs([1, 1, 1], 30)).toEqual([3, 4, 3]);
    for (const fps of [1, 2, 3, 4, 6, 8, 12, 15, 24, 30]) {
      for (const d of gifDelaysCs([1, 1, 1, 2, 1], fps)) expect(d).toBeGreaterThanOrEqual(2);
    }
  });

  it("frame at a boundary belongs to the next frame; past the end is the last", () => {
    const h = [2, 1, 3];
    expect(frameAtMs(h, 8, 249)).toBe(0);
    expect(frameAtMs(h, 8, 250)).toBe(1);
    expect(frameAtMs(h, 8, 375)).toBe(2);
    expect(frameAtMs(h, 8, 99999)).toBe(2);
    expect(frameAtMs(h, 8, -5)).toBe(0);
    expect(frameAtMs([], 8, 10)).toBe(0);
  });

  it("cues repeat on every loop and skip unknown frames", () => {
    expect(cueTimesMs([2, 1, 1], 8, [2, 1, 9], 2)).toEqual([375, 250, 875, 750]);
  });
});
