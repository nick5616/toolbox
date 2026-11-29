import { describe, expect, it } from "vitest";
import goPalette from "../../../core/testdata/flipbook-palette.json";
import { PAPERS } from "./papers";
import { PALETTES, PENCIL_BOX, palette } from "./palettes";

const HEX = /^#[0-9a-f]{6}$/;

describe("palettes", () => {
  it("has the five palettes with 16 distinct-enough valid colours each", () => {
    expect(PALETTES.map((p) => p.id)).toEqual(["pencil-box", "two-tone", "night", "riso", "mono"]);
    for (const p of PALETTES) {
      expect(p.inks, p.id).toHaveLength(16);
      for (const c of p.inks) expect(c, p.id).toMatch(HEX);
      expect(new Set(p.inks).size, p.id).toBe(16);
      expect(p.paper).toMatch(HEX);
    }
    expect(palette("night").id).toBe("night");
  });

  it("Pencil box matches NewDoc's PencilBox in Go (shared vector), slot for slot", () => {
    expect(goPalette.pencilBox).toHaveLength(16);
    expect([...PENCIL_BOX]).toEqual(goPalette.pencilBox);
  });

  it("slots 1-8 of Pencil box are the §3.4 inks and 9-12 are tints, 13-16 shades", () => {
    expect(PENCIL_BOX.slice(0, 8)).toEqual(["#2a2a2e", "#e5533d", "#2f5fd0", "#4c9a52", "#f2b233", "#8a4fa3", "#59b7e6", "#ffffff"]);
    const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    for (let i = 0; i < 4; i++) {
      const base = rgb(PENCIL_BOX[i]!);
      const tint = rgb(PENCIL_BOX[8 + i]!);
      base.forEach((v, k) => expect(tint[k]).toBe(Math.round(v + (255 - v) * 0.45)));
    }
    for (let i = 4; i < 8; i++) {
      const base = rgb(PENCIL_BOX[i]!);
      const shade = rgb(PENCIL_BOX[8 + i]!);
      base.forEach((v, k) => expect(shade[k]).toBe(Math.round(v * 0.65)));
    }
  });

  it("papers are the eight of §3.4", () => {
    expect(PAPERS.map((p) => p.name)).toEqual(["Cream", "White", "Kraft", "Slate", "Black", "Mint", "Blush", "Sky"]);
    for (const p of PAPERS) expect(p.color).toMatch(HEX);
  });
});
