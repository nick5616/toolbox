import { describe, expect, it } from "vitest";
import { clockFor } from "./time";
import { withTune } from "./tunes";

const sections = [0, 8, 16].map((bar, i) => ({ id: "abc"[i]!, name: "", bar, bars: 8, color: "" }));

describe("a section's own tempo", () => {
  it("leans over on both sides by itself, and forgets it when it goes back", () => {
    const print = { bpm: 120, bars: 24, sections, tunes: [] };
    const tunes = withTune(print, "b", { bpm: 140 });
    expect(tunes.map((t) => [t.section, t.bpm, t.ease])).toEqual([["b", 140, 4], ["c", 0, 4]]);
    const legs = clockFor({ ...print, tunes }).legs;
    expect(legs.map((l) => l.bar)).toEqual([0, 4, 5, 6, 7, 8, 12, 13, 14, 15, 16]);
    expect(legs.every((l, i) => !i || Math.abs(l.bpm / legs[i - 1]!.bpm - 1) < 0.045)).toBe(true);
    expect(withTune({ ...print, tunes }, "b", { bpm: 0 })).toEqual([]);
  });
  it("jumps when it is told to", () => {
    const tunes = withTune({ bpm: 120, sections, tunes: withTune({ bpm: 120, sections, tunes: [] }, "b", { bpm: 140 }) }, "b", { ease: 0 });
    expect(clockFor({ bpm: 120, bars: 24, sections, tunes }).legs[1]!.bar).toBe(8);
  });
});
