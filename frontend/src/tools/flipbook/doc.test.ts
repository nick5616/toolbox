import { describe, expect, it } from "vitest";
import {
  autoLayout,
  canAddFrames,
  copyFrameAfter,
  deleteRange,
  duplicateRange,
  fitZoom,
  moveRange,
  newFrameAfter,
  normalizeDoc,
  parseView,
  pingPongRange,
  rangeOf,
  resolveZoom,
  reverseRange,
  setHolds,
  snapLine,
  stepZoom,
  summaryLine,
  touchFrame,
  defaultView,
} from "./doc";
import { makeFrames } from "./testkit";
import type { FlipDoc as BoundDoc } from "@/lib/api";

describe("view", () => {
  it("falls back to the defaults for anything missing or broken", () => {
    expect(parseView("").view).toEqual(defaultView());
    expect(parseView("not json").view).toEqual(defaultView());
    const { view } = parseView(JSON.stringify({ tool: "nope", tip: { size: 5 }, steady: 99, ink: 40, layer: "z" }));
    expect(view.tool).toBe("pen");
    expect(view.tip.size).toBe(4);
    expect(view.steady).toBe(10);
    expect(view.ink).toBe(16);
    expect(view.layer).toBe("a");
  });

  it("knows whether the user chose a layout (a saved pop-out layout doesn't count)", () => {
    expect(parseView(JSON.stringify({ layout: "stacked" })).layoutChosen).toBe(true);
    expect(parseView(JSON.stringify({ layout: "popout" })).layoutChosen).toBe(false);
    expect(parseView("").layoutChosen).toBe(false);
  });
});

describe("layout and zoom", () => {
  it("chooses side by side from 1.3:1 and stacked below it", () => {
    expect(autoLayout(1300, 1000)).toBe("side");
    expect(autoLayout(1299, 1000)).toBe("stacked");
    expect(autoLayout(800, 1000)).toBe("stacked");
    expect(autoLayout(0, 0)).toBe("stacked");
  });

  it("fits whole pixels when it can and fractions when it can't", () => {
    expect(fitZoom(700, 500, 320, 240)).toBe(2);
    expect(fitZoom(1000, 800, 320, 240)).toBe(3);
    expect(fitZoom(160, 120, 320, 240)).toBe(0.5);
    expect(resolveZoom("fit", 700, 500, 320, 240)).toBe(2);
    expect(resolveZoom(8, 700, 500, 320, 240)).toBe(8);
  });

  it("steps through 1, 2, 3, 4, 6, 8, 12, 16", () => {
    expect(stepZoom(1, 1, 2)).toBe(2);
    expect(stepZoom(4, 1, 2)).toBe(6);
    expect(stepZoom(16, 1, 2)).toBe(16);
    expect(stepZoom(1, -1, 2)).toBe(1);
    expect(stepZoom(6, -1, 2)).toBe(4);
    expect(stepZoom("fit", 1, 3)).toBe(4);
    expect(stepZoom("fit", -1, 3)).toBe(2);
  });

  it("snaps a line to 15 degree steps", () => {
    expect(snapLine({ x: 0, y: 0 }, { x: 10, y: 1 })).toEqual({ x: 10, y: 0 });
    const p = snapLine({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(Math.abs(p.x - p.y)).toBeLessThanOrEqual(1); // 45 degrees
  });
});

describe("frame operations", () => {
  const ids = (f: { id: string }[]) => f.map((x) => x.id);

  it("inserts a blank frame after the current one", () => {
    const r = newFrameAfter(makeFrames(3), 0, "newframe");
    expect(ids(r.frames)).toEqual(["frame000", "newframe", "frame001", "frame002"]);
    expect(r.current).toBe(1);
    expect(r.copies).toEqual([]);
  });

  it("a copy starts with the source's ink layers (or only the Top)", () => {
    const frames = makeFrames(2);
    frames[0] = { ...(frames[0] as (typeof frames)[number]), inked: ["a", "b"], hold: 2 };
    const all = copyFrameAfter(frames, 0, ["a", "b", "c"], "copyabcd");
    expect(all.frames[1]).toMatchObject({ id: "copyabcd", hold: 2, inked: ["a", "b"] });
    expect(all.copies).toEqual([{ from: "frame000", to: "copyabcd" }]);
    const top = copyFrameAfter(frames, 0, ["a"], "copytopp");
    expect(top.frames[1]?.inked).toEqual(["a"]);
  });

  it("duplicates and ping-pongs a range with fresh ids", () => {
    const f = makeFrames(4);
    const dup = duplicateRange(f, rangeOf(1, 2));
    expect(dup.frames).toHaveLength(6);
    expect(dup.copies.map((c) => c.from)).toEqual(["frame001", "frame002"]);
    expect(dup.frames[3]?.id).toBe(dup.copies[0]?.to);
    const pp = pingPongRange(f, rangeOf(1, 2));
    expect(pp.copies.map((c) => c.from)).toEqual(["frame002", "frame001"]);
    expect(new Set(ids(pp.frames)).size).toBe(6);
  });

  it("deletes a range but always keeps one frame", () => {
    const f = makeFrames(3);
    expect(ids(deleteRange(f, rangeOf(1, 1))?.frames ?? [])).toEqual(["frame000", "frame002"]);
    expect(deleteRange(f, rangeOf(0, 2))).toBeNull();
    expect(deleteRange(f, rangeOf(2, 2))?.current).toBe(1);
  });

  it("moves and reverses ranges", () => {
    const f = makeFrames(5);
    expect(ids(moveRange(f, rangeOf(0, 1), 3).frames)).toEqual(["frame002", "frame003", "frame004", "frame000", "frame001"]);
    expect(ids(moveRange(f, rangeOf(3, 4), 0).frames)).toEqual(["frame003", "frame004", "frame000", "frame001", "frame002"]);
    expect(ids(reverseRange(f, rangeOf(1, 3)).frames)).toEqual(["frame000", "frame003", "frame002", "frame001", "frame004"]);
  });

  it("clamps holds to 1..60 ticks", () => {
    const f = makeFrames(3);
    expect(setHolds(f, rangeOf(0, 1), 99).map((x) => x.hold)).toEqual([60, 60, 1]);
    expect(setHolds(f, rangeOf(1, 1), 0).map((x) => x.hold)).toEqual([1, 1, 1]);
  });

  it("stops at 999 frames", () => {
    expect(canAddFrames(makeFrames(998))).toBe(true);
    expect(canAddFrames(makeFrames(999))).toBe(false);
    expect(canAddFrames(makeFrames(990), 10)).toBe(false);
  });

  it("marks a layer inked and bumps the revision", () => {
    const f = touchFrame(makeFrames(2), "frame001", "b");
    expect(f[1]).toMatchObject({ inked: ["b"], rev: 1 });
    expect(touchFrame(f, "frame001", "b")[1]).toMatchObject({ inked: ["b"], rev: 2 });
    expect(f[0]?.rev).toBe(0);
  });
});

describe("normalizeDoc", () => {
  it("turns the service's document into the frontend's (no nulls, layers in order)", () => {
    const b = {
      version: 1,
      width: 320,
      height: 240,
      fps: 8,
      loop: true,
      paper: "#f6f1e3",
      inks: new Array<string>(16).fill("#000000"),
      shown: 8,
      layers: [
        { id: "c", name: "Bottom", hidden: false, locked: false },
        { id: "b", name: "Middle", hidden: true, locked: false },
        { id: "a", name: "Top", hidden: false, locked: true },
      ],
      frames: [{ id: "abcd1234", hold: 2, inked: null, rev: 3 }],
      sounds: null,
      cues: null,
      cover: "",
      view: "",
    } as unknown as BoundDoc;
    const d = normalizeDoc(b);
    expect(d.frames[0]).toEqual({ id: "abcd1234", hold: 2, inked: [], rev: 3 });
    expect(d.sounds).toEqual([]);
    expect(d.layers.map((l) => l.id)).toEqual(["c", "b", "a"]);
    expect(d.layers[1]?.hidden).toBe(true);
    expect(d.music).toBeNull();
  });

  it("describes a flipbook for its card", () => {
    expect(summaryLine(48, 6000)).toBe("48 frames · 6.0 s");
    expect(summaryLine(1, null)).toBe("1 frame");
  });
});
