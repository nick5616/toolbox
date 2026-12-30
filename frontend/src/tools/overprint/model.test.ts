import { describe, expect, it } from "vitest";
import { barMs, beatsBetween, clearSpan, emptyBlock, factor, gridError, lay, ownBarAt, stretchTo, tapTempo, toggleKeepsake, trackPart, type Grid, type Placed, type Print } from "./model";
import { emptyDoc } from "./session";

const grid = (bpm: number, firstMs = 0): Grid => ({ bpm, firstMs, steady: true, barsMs: null, confirmed: false, confidence: 1, medianErrMs: 0, problem: "" });

describe("track names", () => {
  const dir = "/music/export/";
  const export_ = ["Proj_2", "Proj_2_01_FX_Impact", "Proj_2_Insert 3", "Proj_2_AB1 Closed Hihat 1"].map((n) => `${dir}${n}.wav`);
  it("names a DAW export's tracks by what follows the song's name", () => {
    expect(export_.map((p) => trackPart(export_, p))).toEqual(["", "01 FX Impact", "Insert 3", "AB1 Closed Hihat 1"]);
  });
  it("keeps a splitter's own part names", () => {
    const split = ["Song (Vocals)", "Song (Drums)", "Song (Bass)", "Song (Other)"].map((n) => `${dir}${n}.wav`);
    expect(split.map((p) => trackPart(split, p))).toEqual(["Vocals", "Drums", "Bass", "Other"]);
  });
});

describe("overprint model", () => {
  it("counts half and double time without stretching", () => {
    expect(factor(85, 170)).toBe(2);
    expect(factor(170, 85)).toBe(0.5);
    expect(factor(100, 120)).toBe(1);
  });

  it("cuts a new stretch out of what is under it", () => {
    const got = clearSpan([emptyBlock("a", "t", 0, 16, 4)], "t", 4, 8);
    expect(got.map((b) => [b.bar, b.bars, b.offset])).toEqual([
      [0, 4, 4],
      [8, 8, 12],
    ]);
  });

  it("lays a half-time song in the print's bars", () => {
    const print = { id: "p", bpm: 170, bars: 16, blocks: [] } as unknown as Print;
    const placed = { group: { grid: grid(85) }, track: { id: "t" } } as unknown as Placed;
    const out = lay(print, placed, 8, 4, 8, "x");
    expect(out.blocks[0]).toMatchObject({ bar: 8, bars: 16, offset: 8 });
    expect(out.bars).toBe(24);
    expect(ownBarAt(out.blocks[0]!, 10, 2, 32)).toBe(5);
  });

  it("loops inside the part it was given", () => {
    const b = { ...emptyBlock("a", "t", 0, 8, 2), loop: true, loopBars: 4 };
    expect(ownBarAt(b, 5, 1, 32)).toBe(3);
  });

  it("measures how late the beats are and fits the tempo far along", () => {
    const g = grid(120, 30);
    const hits = beatsBetween(grid(120, 0), 0, 4000).map((b) => ({ ms: b.ms, strength: 1 }));
    expect(gridError(hits, g, 0, 4000)).toBeCloseTo(30);
    const s = stretchTo(grid(121), 64, barMs(grid(120), 16));
    expect(s.bpm).toBeCloseTo(120);
    expect(s.confirmed).toBe(false);
  });

  it("reads a tempo from taps", () => {
    expect(tapTempo([0, 500])).toBeNull();
    expect(tapTempo([0, 500, 1000, 1500])).toBe(120);
  });

  it("keeps three fragments and lets one go when asked again", () => {
    let doc = emptyDoc();
    for (let i = 0; i < 4; i++) doc = toggleKeepsake(doc, { id: `k${i}`, group: "g", track: "t", bar: i * 8, bars: 4, name: "" });
    expect(doc.keepsakes.map((k) => k.id)).toEqual(["k1", "k2", "k3"]);
    doc = toggleKeepsake(doc, { id: "again", group: "g", track: "t", bar: 8, bars: 4, name: "" });
    expect(doc.keepsakes.map((k) => k.id)).toEqual(["k2", "k3"]);
  });
});
