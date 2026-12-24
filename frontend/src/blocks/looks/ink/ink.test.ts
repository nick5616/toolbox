import { describe, expect, it } from "vitest";
import { blockAt, hitInk, layoutInk, ridge, stageShape, summits, topAt, xOf } from "./layout";
import { inkLoopView, soleCover } from "./renderer";
import type { InkPart, InkScene } from "./types";

const flat = (n: number, v: number) => Array.from({ length: n }, () => v);
const part = (id: string, role: InkPart["role"], energy = 0.8, brightness = 0.5): InkPart => ({ id, role, pigment: 0, perBar: 4, energy: flat(128, energy), brightness: flat(128, brightness), density: flat(128, 0.5), pitch: flat(128, 0.5) });
const scene = (over: Partial<InkScene> = {}): InkScene => ({ bars: 32, parts: [part("keys", "range", 0.8, 0.9), part("bass", "range", 0.8, 0.1), part("voice", "thread"), part("drums", "reeds")], blocks: [], seed: 3, ...over });
const lay = (s: InkScene, from = 0, to = s.bars) => layoutInk(s, { from, to }, 1000, 600, 500);

describe("layout", () => {
  it("is a pure function of the scene, view and size", () => {
    expect(lay(scene())).toEqual(lay(scene()));
    expect(Array.from(lay(scene({ seed: 4 })).ranges[0]!.crest[0]!)).not.toEqual(Array.from(lay(scene()).ranges[0]!.crest[0]!));
  });
  it("puts bright parts at the back and removes muted ones", () => {
    expect(lay(scene()).ranges.map((r) => r.part.id)).toEqual(["keys", "bass"]);
    const s = scene();
    s.parts[0] = { ...s.parts[0]!, muted: true };
    expect(lay(s).ranges.map((r) => r.part.id)).toEqual(["bass"]);
    // the nearer range keeps its place when the far one leaves
    expect(lay(s).ranges[0]!.base).toBe(lay(scene()).ranges[1]!.base);
  });
  it("paints only inside blocks", () => {
    const s = scene({ blocks: [{ id: "b", part: "keys", bar: 8, bars: 8, stage: "bloom" }] });
    const keys = lay(s).ranges[0]!;
    const col = (bar: number) => Math.floor((bar / 32) * 500);
    expect(keys.mask[col(12)]).toBeGreaterThan(0.9);
    expect(keys.mask[col(24)]).toBe(0);
    expect(topAt(keys, col(24))).toBeCloseTo(keys.base);
    expect(blockAt(s, "keys", 24)).toBeNull();
    expect(blockAt(s, "bass", 24)?.stage).toBe("bloom");
  });
  it("draws silence as bare paper", () => {
    const l = lay(scene({ parts: [part("keys", "range", 0)] }));
    expect(Math.max(...l.ranges[0]!.mask)).toBe(0);
  });
  it("keeps mountains in place while the camera pans", () => {
    const a = layoutInk(scene(), { from: 0, to: 16 }, 800, 600, 800);
    const b = layoutInk(scene(), { from: 4, to: 20 }, 800, 600, 800);
    // column 400 of a (bar 8) is column 200 of b
    expect(a.ranges[0]!.crest[0]![400]).toBeCloseTo(b.ranges[0]!.crest[0]![200]!, 0);
    expect(xOf(b, 8)).toBe(200);
  });
  it("orders the stages by how much is there", () => {
    expect(stageShape("seed").mask).toBe(0);
    expect(stageShape("bud").pale).toBeGreaterThan(stageShape("bloom").pale);
    expect(stageShape("pressed").height).toBeLessThan(stageShape("bud").height);
    expect(stageShape("overgrown").height).toBeGreaterThan(1);
  });
  it("keeps outlines within 0..1", () => {
    for (let b = 0; b < 40; b += 0.37) {
      for (const v of [ridge(b, 120, 0.5, 9), summits(b, () => 1, 9)]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("hit testing", () => {
  it("finds the pin, the nearest mountain, the thread, the reeds and the sky", () => {
    const s = scene({ pin: { bar: 16 } });
    const l = lay(s);
    expect(hitInk(l, s, l.pin!.x, l.pin!.y).kind).toBe("pin");
    expect(hitInk(l, s, 100, l.water - 6)).toMatchObject({ kind: "part", part: "bass" });
    expect(hitInk(l, s, 100, l.threads[0]!.y[50]!)).toMatchObject({ kind: "part", part: "voice" });
    expect(hitInk(l, s, 100, l.water + 20)).toMatchObject({ kind: "part", part: "drums" });
    expect(hitInk(l, s, 100, 4)).toMatchObject({ kind: "sky", bar: 3.2 });
  });
  it("names the block, and answers for plots", () => {
    const s = scene({ blocks: [{ id: "b9", part: "bass", bar: 0, bars: 32, stage: "bloom" }], plots: [{ id: "p", bar: 4, bars: 4, note: "" }] });
    const l = lay(s);
    expect(hitInk(l, s, 500, l.water - 6)).toMatchObject({ kind: "part", block: "b9" });
    expect(hitInk(l, s, xOf(l, 6), 400)).toMatchObject({ kind: "plot", plot: "p" });
  });
});

describe("the looping video", () => {
  it("ends where it began", () => {
    const a = inkLoopView(0, 60, 96, 16 / 9);
    const b = inkLoopView(60, 60, 96, 16 / 9);
    expect(b.view.from).toBeCloseTo(a.view.from);
    expect(b.playhead).toBeCloseTo(a.playhead);
    expect(inkLoopView(30, 60, 96, 16 / 9).playhead).toBeCloseTo(96);
  });
});

describe("the cover in the sky", () => {
  const cover = (key: string) => ({ key, image: {} as HTMLCanvasElement });
  const painted = (...keys: (string | null)[]) => scene({ parts: keys.map((k, i) => ({ ...part(`p${i}`, "range"), ...(k ? { cover: cover(k) } : {}) })) });

  it("is there only when the whole piece is one song's", () => {
    expect(soleCover(painted("a", "a"))?.key).toBe("a");
    expect(soleCover(painted("a", "b"))).toBeUndefined();
    expect(soleCover(painted("a", null))).toBeUndefined();
    expect(soleCover(painted(null, null))).toBeUndefined();
    expect(soleCover(scene({ parts: [] }))).toBeUndefined();
  });
});
