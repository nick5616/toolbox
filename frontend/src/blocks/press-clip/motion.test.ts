import { describe, expect, it } from "vitest";
import { layoutOf, setLine } from "./layout";
import { barAt, groundAt, lastKick, lineAt, LINE_HOLD, slipAt, WIPE_SEC } from "./motion";
import { SIZES, type ClipSpec } from "./types";

const section = (from: number, plate: number) => ({ from, to: from + 4, name: "", lift: false, plate, song: "" });
const spec = {
  kicks: [{ at: 1, amt: 1 }],
  plates: [{}, {}],
  press: { seed: 7 },
  sections: [section(0, 0), section(4, 1), section(8, 1)],
  bars: [-1, 1, 3],
} as unknown as ClipSpec;
const far = (t: number) => Math.hypot(...slipAt(spec, t)[1]!);

describe("a clip's motion", () => {
  it("slips out of register on a kick and snaps back", () => {
    expect(far(0.9)).toBeLessThan(3);
    expect(far(1)).toBeGreaterThan(18);
    expect(far(1.6)).toBeLessThan(3);
    expect(lastKick(spec.kicks, 0.5)).toBe(-1);
  });
  it("squeegees a new song across once", () => {
    expect(groundAt(spec, 4)).toMatchObject({ plate: 1, under: 0, wipe: 0 });
    expect(groundAt(spec, 4 + WIPE_SEC).wipe).toBe(1);
    // the same song going on into the next section is not a change
    expect(groundAt(spec, 8.1).wipe).toBe(1);
  });
  it("counts bars and holds a sung line a moment", () => {
    expect(barAt(spec, 2)).toBe(1.5);
    const lines = [{ at: 1, end: 2, plate: 0, words: [] }];
    expect(lineAt(lines, 0.5)).toBeNull();
    expect(lineAt(lines, 2 + LINE_HOLD - 0.1)).toBe(lines[0]);
    expect(lineAt(lines, 2 + LINE_HOLD)).toBeNull();
  });
});

describe("the words on the poster", () => {
  it("stay inside their box in every shape", () => {
    const words = "all the windows know my name and nothing here was ever still".split(" ");
    for (const size of Object.values(SIZES)) {
      const { words: box, most } = layoutOf(size);
      const rows = setLine(words, box, most, (t) => t.length * 0.5);
      expect(rows.flatMap((r) => r.words.map((w) => w.text))).toEqual(words);
      for (const r of rows) {
        expect(r.w).toBeLessThanOrEqual(box.w + 1e-6);
        expect(r.y).toBeGreaterThanOrEqual(box.y - 1e-6);
        expect(r.y + r.size).toBeLessThanOrEqual(box.y + box.h + 1e-6);
      }
    }
  });
});
