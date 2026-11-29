import { describe, expect, it } from "vitest";
import { createInkStore } from "./frames/cache";
import { fakeBackend, makeFrame } from "./frames/testkit";
import { applyInkPatch, createHistory, createStrokeRecorder, opBytes, patchFor } from "./history";
import { drawSegment, newBitmap, segmentBounds } from "./ink/raster";
import type { DocSnapshot, FrameSnapshot, HistoryOp, Tip } from "./types";

const inkOp = (n = 4): HistoryOp => ({ kind: "ink", patches: [patchFor("f", "a", { x: 0, y: 0, w: 2, h: 2 }, new Uint8Array(n / 2), new Uint8Array(n / 2))] });
const docSnap = (fps: number): DocSnapshot => ({ inks: [], shown: 8, paper: "#fff", layers: [], fps, loop: true, music: null, sounds: [], cues: [] });
const snap = (ids: string[], inks?: Record<string, Uint8Array>): FrameSnapshot => ({ frames: ids.map((i) => makeFrame(i)), cues: [], current: 0, inks });

describe("createHistory", () => {
  it("undoes and redoes in order", () => {
    const h = createHistory();
    const a = inkOp();
    const b: HistoryOp = { kind: "doc", before: docSnap(8), after: docSnap(12) };
    h.push(a);
    h.push(b);
    expect(h.canUndo()).toBe(true);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBe(b);
    expect(h.undo()).toBe(a);
    expect(h.undo()).toBeNull();
    expect(h.canRedo()).toBe(true);
    expect(h.redo()).toBe(a);
    expect(h.redo()).toBe(b);
    expect(h.redo()).toBeNull();
  });
  it("a new push drops the redo stack", () => {
    const h = createHistory();
    h.push(inkOp());
    h.undo();
    expect(h.canRedo()).toBe(true);
    h.push(inkOp());
    expect(h.canRedo()).toBe(false);
  });
  it("keeps at most 200 steps by default, dropping the oldest", () => {
    const h = createHistory();
    const ops = Array.from({ length: 250 }, () => inkOp());
    for (const o of ops) h.push(o);
    let n = 0;
    let last: HistoryOp | null = null;
    for (let o = h.undo(); o; o = h.undo()) {
      n++;
      last = o;
    }
    expect(n).toBe(200);
    expect(last).toBe(ops[50]);
  });
  it("keeps within the byte budget, counting patch bytes", () => {
    const h = createHistory({ maxBytes: 1000 });
    const big = (): HistoryOp => ({ kind: "ink", patches: [patchFor("f", "a", { x: 0, y: 0, w: 20, h: 10 }, new Uint8Array(200), new Uint8Array(200))] });
    expect(opBytes(big())).toBeGreaterThan(400);
    for (let i = 0; i < 5; i++) h.push(big());
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(2);
  });
  it("always keeps the newest op even if it alone exceeds the budget", () => {
    const h = createHistory({ maxBytes: 10 });
    h.push(inkOp());
    expect(h.canUndo()).toBe(true);
  });
  it("clear empties both stacks", () => {
    const h = createHistory();
    h.push(inkOp());
    h.push(inkOp());
    h.undo();
    h.clear();
    expect(h.canUndo() || h.canRedo()).toBe(false);
  });
  it("counts removed frames' inks in a frames op", () => {
    const inks = { "f1/a": new Uint8Array(5000) };
    const op: HistoryOp = { kind: "frames", before: snap(["f1", "f2"], inks), after: snap(["f2"]) };
    expect(opBytes(op)).toBeGreaterThan(5000);
  });
});

describe("undoing a frame delete restores its inks", () => {
  it("round-trips through pack, history and restore", async () => {
    const be = fakeBackend();
    const store = createInkStore("p", 8, 8, be);
    const drawn = newBitmap(8, 8);
    drawn.data[9] = 5;
    store.put("f1", "a", drawn);
    // Delete frame f1: capture its inks, forget it, record the op.
    const inks = await store.pack("f1", ["a", "b", "c"]);
    store.drop("f1");
    const h = createHistory();
    h.push({ kind: "frames", before: snap(["f1", "f2"], inks), after: snap(["f2"]) });
    // Undo: the op says what to restore.
    const op = h.undo();
    expect(op?.kind).toBe("frames");
    if (op?.kind !== "frames") throw new Error("not a frames op");
    expect(op.before.frames.map((f) => f.id)).toEqual(["f1", "f2"]);
    await store.restore(op.before.inks ?? {});
    const back = await store.get("f1", "a");
    expect(back.data[9]).toBe(5);
    expect(store.dirtyKeys()).toEqual(["f1/a"]); // saved again
    // Redo deletes it again.
    expect(h.redo()?.kind).toBe("frames");
  });
});

describe("applyInkPatch", () => {
  it("writes before on undo and after on redo", () => {
    const b = newBitmap(4, 4);
    const p = patchFor("f", "a", { x: 1, y: 1, w: 2, h: 1 }, new Uint8Array([0, 0]), new Uint8Array([3, 4]));
    expect(applyInkPatch(b, p, "redo")).toEqual({ x: 1, y: 1, w: 2, h: 1 });
    expect(Array.from(b.data.subarray(4, 8))).toEqual([0, 3, 4, 0]);
    applyInkPatch(b, p, "undo");
    expect(Array.from(b.data.subarray(4, 8))).toEqual([0, 0, 0, 0]);
  });
});

describe("createStrokeRecorder", () => {
  const tip: Tip = { size: 4, shape: "round", pattern: "solid", pressure: false };
  it("records exactly the changed pixels with their before and after, and undoes cleanly", () => {
    const b = newBitmap(64, 64);
    b.data.fill(0);
    b.data[20 * 64 + 20] = 9; // pre-existing ink the stroke will cover
    const orig = b.data.slice();
    const rec = createStrokeRecorder(b);
    let at = { x: 10, y: 20 };
    for (const to of [{ x: 30, y: 20 }, { x: 30, y: 40 }, { x: 5, y: 50 }]) {
      rec.prepare(segmentBounds(at, to, tip));
      drawSegment(b, at, to, tip, 2, "pen");
      at = to;
    }
    const patch = rec.finish("f", "a")!;
    expect(patch).not.toBeNull();
    const drawn = b.data.slice();
    expect(drawn).not.toEqual(orig);
    applyInkPatch(b, patch, "undo");
    expect(b.data).toEqual(orig);
    applyInkPatch(b, patch, "redo");
    expect(b.data).toEqual(drawn);
    // Trimmed: smaller than the bounding box of the endpoints plus tip.
    expect(patch.w * patch.h).toBeLessThan(64 * 64);
    expect(patch.before.length).toBe(patch.w * patch.h);
  });
  it("returns null when nothing changed", () => {
    const b = newBitmap(8, 8);
    const rec = createStrokeRecorder(b);
    rec.prepare({ x: 0, y: 0, w: 4, h: 4 });
    expect(rec.finish("f", "a")).toBeNull();
    expect(createStrokeRecorder(b).finish("f", "a")).toBeNull();
  });
  it("clips prepared rects to the bitmap", () => {
    const b = newBitmap(8, 8);
    const rec = createStrokeRecorder(b);
    rec.prepare({ x: -5, y: -5, w: 8, h: 8 });
    drawSegment(b, { x: 0, y: 0 }, { x: 0, y: 0 }, tip, 1, "pen");
    const p = rec.finish("f", "a")!;
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
  });
});
