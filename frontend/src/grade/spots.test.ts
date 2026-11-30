import { describe, expect, it } from "vitest";
import { clipAuxOf, auxRefs } from "@/viz/edit/clipAux";
import { MAX_POSTS } from "./compile";
import { defaultPixel, regionWeight } from "./math";
import { packOp, parseTable } from "./pack";
import { applyGradePlan } from "./plan";
import { colorPiece, compileGrade, emptySpots, newSpot, normalizeSpots, objectPiece, parseSpots, spotActive, spotPosts, type SpotSet } from "./spots";
import type { GradeOp, GradeRecipe } from "./types";
import type { EditProject } from "@/lib/api";

const aux = { depth: false, subject: false, people: false };

function op(id: string, kind: GradeOp["kind"], over: Partial<GradeOp> = {}): GradeOp {
  return { id, kind, on: true, amount: 1, region: { kind: "all" }, params: {}, ...over };
}
const noir: GradeRecipe = { v: 1, name: "Noir", tier: "film", seed: 0, wildCurve: "linear", ops: [op("aaaaaa", "balance", { params: { saturation: 0 } })] };

function setOf(...spots: SpotSet["spots"]): SpotSet {
  return { ...emptySpots(), spots, map: "/c/spots-1.png" };
}

const nails = () => ({ ...newSpot("nails1", "Nails"), pieces: [objectPiece("p00001", [{ x: 0.4, y: 0.6, pos: true }])] });

describe("spot regions", () => {
  it("packs the slots bit mask and weighs by the largest selected channel", () => {
    const row = packOp({ kind: "gate", amount: 1, region: { kind: "spot", slots: 5 }, params: {} });
    expect(row[2]).toBe(9);
    expect(row[5]).toBe(5);
    const w = (spots: [number, number, number]) => regionWeight(row, 0, 0.5, defaultPixel({ spots }));
    expect(w([0.2, 0.9, 0.4])).toBeCloseTo(0.4); // G (slot 1) isn't selected
    expect(w([0.7, 0, 0])).toBeCloseTo(0.7);
    expect(regionWeight(row, 0, 0.5, defaultPixel())).toBe(0); // no map = nothing selected
    const inv = packOp({ kind: "gate", amount: 1, region: { kind: "spot", slots: 1, invert: true }, params: {} });
    expect(regionWeight(inv, 0, 0.5, defaultPixel({ spots: [1, 0, 0] }))).toBe(0);
  });
});

describe("normalizeSpots", () => {
  it("clamps, drops what it can't read and keeps at most three", () => {
    const raw = {
      spots: [
        { id: "abc123", name: "x".repeat(60), keep: "weird", pop: 4, hue: -999, limit: { on: true, tol: 3, hex: "red", auto: "#AABBCC" }, pieces: [{ id: "p00001", kind: "object", points: [{ x: 3, y: -1 }] }, { id: "bad", kind: "color" }, { id: "p00002", kind: "brush" }] },
        { id: "abc123" },
        { id: "def456" },
        { id: "ghi789" },
        { id: "jkl012" },
      ],
      map: "/m.png",
      overlays: ["/o.png", 7],
    };
    const s = normalizeSpots(raw);
    expect(s.spots.map((x) => x.id)).toEqual(["abc123", "def456", "ghi789"]);
    const a = s.spots[0]!;
    expect([...a.name].length).toBe(40);
    expect(a.keep).toBe("");
    expect(a.pop).toBe(1);
    expect(a.hue).toBe(-180);
    expect(a.limit).toEqual({ on: true, tol: 1, hex: "", auto: "#aabbcc" });
    expect(a.pieces).toHaveLength(1);
    expect(a.pieces[0]!.points[0]).toEqual({ x: 1, y: 0, pos: true });
    expect(s.overlays).toEqual(["/o.png", ""]);
    expect(parseSpots("not json")).toEqual(emptySpots());
  });

  it("says when a selection draws something", () => {
    expect(spotActive(nails())).toBe(true);
    expect(spotActive({ ...nails(), on: false })).toBe(false);
    expect(spotActive({ ...nails(), keep: "", pop: 0 })).toBe(false);
    expect(spotActive({ ...nails(), pieces: [colorPiece("p00009", 0.5, 0.5, 0.2, true, true)] })).toBe(false); // only a minus piece
  });
});

describe("compileGrade", () => {
  it("is compileRecipe without selections or without their map", () => {
    const plain = compileGrade(noir, 0.5, aux, null, false);
    expect(compileGrade(noir, 0.5, aux, setOf(nails()), false)).toEqual(plain);
    expect(compileGrade(noir, 0.5, aux, emptySpots(), true)).toEqual(plain);
  });

  it("stashes first, restores each keep mode, then the treatments on their slots", () => {
    const a = { ...nails(), keep: "color" as const, pop: 0.5 };
    const b = { ...newSpot("lips01", "Lips"), keep: "shot" as const, pop: 0, hue: 30, pieces: [colorPiece("p00002", 0.5, 0.3, 0.2, true)] };
    const c = { ...newSpot("dress1", "Dress"), keep: "" as const, pop: 0, bright: 0.5, pieces: [colorPiece("p00003", 0.5, 0.8, 0.2, false)] };
    const posts = compileGrade(noir, 0.5, aux, setOf(a, b, c), true);
    expect(posts[0]!.params.stash).toBe("spots");
    const restores = posts.filter((p) => p.params.restore === "spots");
    expect(restores.map((p) => p.params.restoreMode)).toEqual(["color", "pixels"]);
    expect(parseTable(restores[0]!.params.table).ops[0]!.region).toEqual({ kind: "spot", slots: 1, invert: true });
    expect(parseTable(restores[1]!.params.table).ops[0]!.region).toEqual({ kind: "spot", slots: 2, invert: true });
    const last = posts[posts.length - 1]!;
    const rows = parseTable(last.params.table).ops;
    expect(rows.map((r) => [r.kind, r.region])).toEqual([
      ["balance", { kind: "spot", slots: 1 }],
      ["hsl", { kind: "spot", slots: 2 }],
      ["balance", { kind: "spot", slots: 4 }],
    ]);
    expect(rows[0]!.params.saturation).toBeCloseTo(1.75);
    expect(rows[1]!.params.hue).toEqual([30, 30, 30, 30, 30, 30]);
  });

  it("leaves the look the posts the selections don't use", () => {
    // Eight spatial ops: the look alone would take MAX_POSTS.
    const kinds = ["glow", "halation", "chromatic", "halftone", "glitch", "vhs", "sharpen", "mirror"] as const;
    const busy: GradeRecipe = { ...noir, ops: kinds.map((k, i) => op(`op${i}xxx`, k, { amount: 0.2 + i * 0.1 })) };
    const posts = compileGrade(busy, 1, aux, setOf({ ...nails(), keep: "color", pop: 0.3 }), true);
    expect(posts.length).toBeLessThanOrEqual(MAX_POSTS);
    expect(posts[0]!.params.stash).toBe("spots");
    expect(posts[posts.length - 1]!.id).toBe("spots-look");
  });

  it("no stash when nothing is restored", () => {
    const posts = spotPosts(setOf({ ...nails(), keep: "", pop: 0.4 }), true);
    expect(posts.before).toEqual([]);
    expect(posts.after.map((p) => p.id)).toEqual(["spots-look"]);
  });
});

describe("the spot map reaches the clip", () => {
  it("is the clip's s:<id> image", () => {
    const files = { streams: {}, images: { "s:c1": "/m.png" } };
    expect(clipAuxOf({ id: "c1" }, files).spots).toEqual({ still: "s:c1" });
    expect(clipAuxOf({ id: "c2" }, files).spots).toBeUndefined();
    expect(auxRefs({ spots: { still: "s:c1" } }).spots).toEqual({ key: "s:c1", image: true });
  });

  it("applyGradePlan compiles the plan's selections when the map is there", () => {
    const project = {
      tracks: [{ id: "t1", kind: "video", name: "V", muted: false, locked: false, matte: "", clips: [{ id: "c1", kind: "image", effects: "" }] }],
    } as unknown as EditProject;
    const spotsJson = JSON.stringify(setOf({ ...nails(), keep: "color", pop: 0.4 }));
    const withMap = applyGradePlan(project, { recipeJson: JSON.stringify(noir), wild: 0.5, spotsJson }, { streams: {}, images: { "s:c1": "/m.png" } });
    expect(withMap.posts[0]!.params.stash).toBe("spots");
    const without = applyGradePlan(project, { recipeJson: JSON.stringify(noir), wild: 0.5, spotsJson }, { streams: {}, images: {} });
    expect(without.posts.some((p) => p.params.stash)).toBe(false);
  });
});
