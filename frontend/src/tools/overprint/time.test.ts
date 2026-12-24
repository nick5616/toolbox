import { describe, expect, it } from "vitest";
import { clockFor } from "./time";

const sections = [0, 8, 16].map((bar, i) => ({ id: "agz"[i]!, name: "", bar, bars: 8, color: "" }));
const tune = (section: string, bpm: number, glide = false) => ({ section, bpm, glide, host: "", key: "", match: "" });

describe("a print's clock", () => {
  it("is one tempo until a section has its own", () => {
    expect(clockFor({ bpm: 120, bars: 24, sections }).seconds).toBe(48);
    const c = clockFor({ bpm: 120, bars: 24, sections, tunes: [tune("z", 150)] });
    expect(c.legs).toHaveLength(2);
    expect(c.seconds).toBeCloseTo(32 + 8 * 1.6, 9);
  });
  it("glides a bar at a time, and reads both ways", () => {
    const c = clockFor({ bpm: 120, bars: 24, sections, tunes: [tune("z", 150), tune("g", 0, true)] });
    expect(c.legs).toHaveLength(10);
    for (let bar = 0; bar <= 24; bar += 0.7) expect(c.bar(c.at(bar))).toBeCloseTo(bar, 6);
  });
});
