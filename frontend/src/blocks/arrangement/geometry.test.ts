import { describe, expect, it } from "vitest";
import { barAt, blocksIn, bloomFromY, bloomY, buildLanes, clampView, gainFromY, gainY, hitTest, xOf, zoomAt, type HitContext } from "./geometry";
import { makeBlock, normal } from "./scores";

describe("lanes and view", () => {
  const { score } = normal();
  const lanes = buildLanes(score, score.blocks!);
  it("orders lanes by part and marks the first of each", () => {
    expect(lanes.map((l) => l.part)).toEqual(["lead-vocal", "drums", "drums", "bass", "music", "lead", "texture", "fx"]);
    expect(lanes.map((l) => l.first)).toEqual([true, true, false, true, true, true, true, true]);
  });
  it("puts a block that changed part in that part's lane", () => {
    const moved = buildLanes(score, [makeBlock("x", "pad", 0, 4, { lane: "fx" })]);
    expect(moved.find((l) => l.key === "fx/pad")?.blocks).toHaveLength(1);
  });
  it("zooms about a bar and stays by the song", () => {
    const v = zoomAt({ from: 0, to: 40 }, 20, 2, 40);
    expect(xOf(v, 1000, 20)).toBeCloseTo(500);
    expect(barAt(v, 1000, 500)).toBeCloseTo(20);
    expect(clampView({ from: -5, to: 5 }, 40)).toEqual({ from: 0, to: 10 });
    expect(zoomAt(v, 20, 1e9, 40).to - zoomAt(v, 20, 1e9, 40).from).toBe(0.5);
  });
  it("finds edges, bodies, points and boxes", () => {
    const c: HitContext = { lanes, laneH: 56, view: { from: 0, to: 40 }, width: 800, mode: "level", selected: new Set() };
    // d1 is at bar 4, four bars long, in the second lane.
    expect(hitTest(c, 81, 80)).toMatchObject({ zone: "trimStart", block: { id: "d1" } });
    expect(hitTest(c, 159, 80)).toMatchObject({ zone: "trimEnd" });
    expect(hitTest(c, 120, 80)).toMatchObject({ zone: "body", block: { id: "d1" } });
    expect(hitTest(c, 20, 80).block).toBeNull();
    expect(blocksIn(c, 90, 60, 100, 100)).toEqual(["d1"]);
    // v1's second level point sits six bars in.
    expect(hitTest(c, xOf(c.view, 800, 14), 3 + gainY(0, 50))).toMatchObject({ zone: "point", point: 1 });
  });
  it("reads levels and stages back from the drawing", () => {
    for (const db of [12, 3, 0, -6, -36]) expect(gainFromY(gainY(db, 50), 50)).toBeCloseTo(db);
    for (const v of [0, 1.5, 4]) expect(bloomFromY(bloomY(v, 50), 50)).toBeCloseTo(v);
  });
});
