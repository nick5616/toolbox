import { describe, expect, it } from "vitest";
import { fieldsOf, voiceOf } from "./field";
import { inRegister } from "./register";
import { pitchFor, rasterise, PITCH } from "./renderer";
import { LAYOUTS, type PressGroup, type PressPrint } from "./types";

const group = (id: string, ink: number, v = 0.8): PressGroup => ({ id, ink, lanes: (["vocals", "drums", "bass", "music"] as const).map((kind, k) => ({ kind, energy: Array.from({ length: 64 }, (_, i) => v * (0.5 + 0.5 * Math.abs(Math.sin(i * (k + 1) * 0.3)))) })) });
const print = (over: Partial<PressPrint> = {}): PressPrint => ({ id: "p", groups: [group("a", 0), group("b", 1)], layout: "round", seed: 5, angle: 0.7, ...over });
const inked = (d: Uint8Array, channel: number) => d.reduce((n, v, i) => n + (i % 4 === channel && v > 20 ? 1 : 0), 0);

describe("plates", () => {
  it("every layout puts both songs on paper, the same way every time", () => {
    for (const layout of LAYOUTS) {
      const a = rasterise(fieldsOf(print({ layout })), 90);
      expect(rasterise(fieldsOf(print({ layout })), 90).data, layout).toEqual(a.data);
      expect(inked(a.data, 0), layout).toBeGreaterThan(150);
      expect(inked(a.data, 1), layout).toBeGreaterThan(150);
    }
  });
  it("silence prints nothing", () => {
    for (const layout of LAYOUTS) {
      const g = rasterise(fieldsOf(print({ layout, groups: [group("a", 0, 0)] })), 60);
      expect(inked(g.data, 0), layout).toBe(0);
    }
  });
  it("blocks decide what plays where", () => {
    const v = voiceOf(print({ blocks: [{ group: 0, lane: "bass", from: 0.5, to: 1, src: 0 }] }), 0);
    expect(v.value(0, 0.25)).toBe(0);
    expect(v.value(0, 0.75)).toBeGreaterThan(0);
    // lanes without a block are silent once a print is arranged
    expect(v.value(1, 0.75)).toBe(0);
  });
  it("the seed changes the plate", () => {
    expect(rasterise(fieldsOf(print({ seed: 6 })), 60).data).not.toEqual(rasterise(fieldsOf(print()), 60).data);
  });
  it("coarsens the screen for thumbnails only", () => {
    expect(pitchFor(3600)).toBe(PITCH);
    expect(pitchFor(150) * 150).toBeCloseTo(3.6);
  });
  it("registers within a few milliseconds", () => {
    expect(inRegister(4)).toBe(true);
    expect(inRegister(-30)).toBe(false);
  });
});
