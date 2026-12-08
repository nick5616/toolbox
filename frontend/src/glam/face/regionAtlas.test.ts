import { describe, expect, it } from "vitest";
import { paintAtlasKey, paintColors } from "./paintAtlas";
import { atlasOps, opUvPoints, uvFromCanonical } from "./regionAtlas";
import * as R from "./regions";

describe("uvFromCanonical", () => {
  it("returns a vertex's own UV at its position (front vertices)", () => {
    let checked = 0;
    for (const i of [1, 4, 6, 9, 13, 14, 61, 291, 50, 280, 133, 33, 105, 168, 152, 10]) {
      const [x, y] = R.canonicalOf(i);
      const uv = uvFromCanonical(x, y);
      expect(uv, `vertex ${i}`).not.toBeNull();
      const [u, v] = R.uvOf(i);
      expect(Math.abs((uv as [number, number])[0] - u), `u of ${i}`).toBeLessThan(0.02);
      expect(Math.abs((uv as [number, number])[1] - v), `v of ${i}`).toBeLessThan(0.02);
      checked++;
    }
    expect(checked).toBe(16);
  });
  it("is null outside the face", () => {
    expect(uvFromCanonical(30, 30)).toBeNull();
    expect(uvFromCanonical(0, -20)).toBeNull();
  });
});

describe("atlasOps", () => {
  const chans = atlasOps();
  it("has the twelve channels once each", () => {
    expect(chans.map((c) => c.ch)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(new Set(chans.map((c) => c.name)).size).toBe(12);
    for (const c of chans) expect(c.ops.length, c.name).toBeGreaterThan(0);
  });
  it("every shape lands on the mesh (UV inside 0..1) and its mirror twin is on the other side", () => {
    for (const c of chans) {
      for (const op of c.ops) {
        const pts = opUvPoints(op);
        for (const [pi, p] of pts.entries()) {
          const where = op.kind === "stroke" || op.kind === "poly" ? JSON.stringify(op.pts[pi]) : op.kind === "ellipse" ? JSON.stringify(op.c) : "";
          expect(p, `${c.name} ${op.kind} point ${where} on the face`).not.toBeNull();
          const [u, v] = p as [number, number];
          expect(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${c.name}: ${u}, ${v}`).toBe(true);
        }
      }
    }
    const apple = chans.find((c) => c.name === "blushApple")!.ops;
    const us = apple.map((op) => (opUvPoints(op)[0] as [number, number])[0]);
    expect(Math.min(...us)).toBeLessThan(0.4);
    expect(Math.max(...us)).toBeGreaterThan(0.6);
  });
  it("lips, eye zones and brows sit where the canonical landmarks put them", () => {
    const mean = (pts: Array<[number, number]>, k: 0 | 1) => pts.reduce((s, p) => s + p[k], 0) / pts.length;
    const lips = opUvPoints(chans[0]!.ops[0]!) as Array<[number, number]>;
    expect(mean(lips, 0)).toBeCloseTo(0.5, 1);
    expect(mean(lips, 1)).toBeGreaterThan(0.25);
    expect(mean(lips, 1)).toBeLessThan(0.36);
    const zones = chans[1]!.ops.map((op) => opUvPoints(op) as Array<[number, number]>);
    expect(mean(zones[0]!, 0)).toBeLessThan(0.45); // person's right eye: u < 0.5
    expect(mean(zones[1]!, 0)).toBeGreaterThan(0.55);
    // eye zone is above the mouth
    expect(mean(zones[0]!, 1)).toBeGreaterThan(mean(lips, 1));
  });
});

describe("paint atlas keys", () => {
  it("fills colours from the design's defaults and keys on design, colours and seed", () => {
    const base = { design: "freckles", colors: [] as string[], finish: "matte" as const, opacity: 1 };
    expect(paintColors(base)).toEqual(["#8d5524"]);
    expect(paintColors({ ...base, colors: ["#112233", "#445566"] })).toEqual(["#112233"]);
    expect(paintColors({ ...base, design: "no-such-design" })).toEqual([]);
    const a = paintAtlasKey({ ...base, colors: ["#AA0000"] });
    expect(a).toBe(paintAtlasKey({ ...base, colors: ["#aa0000"] }));
    expect(a).not.toBe(paintAtlasKey({ ...base, colors: ["#aa0001"] }));
    expect(a).not.toBe(paintAtlasKey({ ...base, colors: ["#aa0000"], seed: 4 }));
    // opacity and finish don't change the atlas
    expect(a).toBe(paintAtlasKey({ ...base, colors: ["#aa0000"], finish: "neon", opacity: 0.3 }));
  });
});
