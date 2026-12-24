import { describe, expect, it } from "vitest";
import { emptyBlock, type Print } from "../model";
import { kindOfSection, loudAt, stepOf, STEPS, washOf, type Heard } from "./loud";

const print = { blocks: [{ ...emptyBlock("b", "v", 4, 8, 0), fadeIn: 4 }], mix: [] } as unknown as Print;
const sheet = (p: Partial<Heard> = {}): Heard => ({ print, solo: [], ...p });

describe("how loud the bed says a track is", () => {
  it("reads blocks, fades, solo and quiet when the engine says nothing", () => {
    expect(loudAt(sheet(), "v", 2)).toBe(0);
    expect(loudAt(sheet(), "v", 6)).toBeCloseTo(0.5);
    expect(loudAt(sheet(), "v", 10)).toBe(1);
    expect(loudAt(sheet({ solo: ["other"] }), "v", 10)).toBe(0);
    expect(loudAt(sheet({ quiet: [{ source: "v", bar: 9, bars: 2 }] }), "v", 10)).toBe(0);
  });
  it("takes the engine's word when it has one", () => {
    expect(loudAt(sheet({ loud: [{ source: "v", step: 4, v: [0.5, 0.5, 0.125] }] }), "v", 10)).toBe(0.25);
  });
  it("is full ink at full level, paler below, and nothing only when silent", () => {
    expect(stepOf(1)).toBe(STEPS);
    expect(stepOf(0.25)).toBeLessThan(stepOf(0.5));
    expect(stepOf(0.01)).toBe(1);
    expect(stepOf(0)).toBe(0);
  });
  it("knows a section by its name and paints it down the bed", () => {
    expect(kindOfSection("Chorus: Creep")).toBe("chorus");
    expect(kindOfSection("Outro")).toBe("outro");
    expect(washOf([], 10)).toBe("none");
    expect(washOf([{ name: "Verse", bar: 0, bars: 8 }], 10)).toContain("80px");
  });
});
