import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InkStore } from "@/flipbook/api";
import type { FlipDoc, FlipView, InkPatch } from "@/flipbook/types";
import { createDeskController, createSteady, type DeskController, type DeskHost } from "./deskController";
import { defaultView } from "./doc";
import { engine } from "./engine";
import { emptyBackend, makeDoc, px } from "./testkit";

/** A Desk on a 16 × 12 flipbook with the stand-in engine behind the adapter. */
async function setup(over: Partial<FlipView> = {}, patchDoc?: (d: FlipDoc) => void) {
  const doc = makeDoc(3);
  patchDoc?.(doc);
  const store: InkStore = engine.createInkStore("p", doc.width, doc.height, emptyBackend());
  for (const f of doc.frames) for (const l of ["a", "b", "c"] as const) await store.get(f.id, l);
  const view: FlipView = { ...defaultView(), ...over };
  const commits: InkPatch[][] = [];
  const hints: string[] = [];
  const state = { frame: 0, selected: false, ink: view.ink };
  const host: DeskHost = {
    doc: () => doc,
    view: () => view,
    frameIndex: () => state.frame,
    store: () => store,
    selectMode: () => "rect",
    stamp: () => engine.BUILTIN_STAMPS[0] ? { bmp: engine.BUILTIN_STAMPS[0].bmp, user: false } : null,
    range: () => ({ from: 0, to: 2 }),
    setInk: (i) => {
      state.ink = i;
    },
    commit: (p) => void commits.push(p),
    redraw: () => undefined,
    changed: () => undefined,
    hint: (m) => void hints.push(m),
    selection: (has) => {
      state.selected = has;
    },
  };
  const c: DeskController = createDeskController(host);
  return { doc, store, view, commits, hints, state, c };
}

const f0 = "frame000";

describe("pen and eraser", () => {
  it("a stroke draws in the current ink and is one history patch with before and after", async () => {
    const { c, store, commits } = await setup({ ink: 2, tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    c.down({ x: 2, y: 3 });
    c.move({ x: 6, y: 3 });
    c.up();
    expect(px(store, f0, "a", 2, 3)).toBe(2);
    expect(px(store, f0, "a", 6, 3)).toBe(2);
    expect(px(store, f0, "a", 4, 4)).toBe(0);
    expect(commits).toHaveLength(1);
    const p = commits[0]?.[0] as InkPatch;
    expect(p).toMatchObject({ frame: f0, layer: "a", x: 2, y: 3, w: 5, h: 1 });
    expect([...p.before]).toEqual([0, 0, 0, 0, 0]);
    expect([...p.after]).toEqual([2, 2, 2, 2, 2]);
  });

  it("the eraser removes ink and a stroke that changes nothing records nothing", async () => {
    const { c, store, commits } = await setup({ ink: 3, tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    c.down({ x: 1, y: 1 });
    c.up();
    expect(px(store, f0, "a", 1, 1)).toBe(3);
    commits.length = 0;
    const { c: e, store: es, commits: ec } = await setup({ tool: "eraser", tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    e.down({ x: 1, y: 1 });
    e.up();
    expect(px(es, f0, "a", 1, 1)).toBe(0);
    expect(ec).toHaveLength(0);
  });

  it("a tone pattern only paints where its mask is on", async () => {
    const { c, store } = await setup({ ink: 1, tip: { size: 8, shape: "square", pattern: "tone50", pressure: false } });
    c.down({ x: 8, y: 6 });
    c.up();
    const b = store.peek(f0, "a");
    const on = b ? [...b.data].filter((v) => v === 1).length : 0;
    expect(on).toBeGreaterThan(20);
    expect(on).toBeLessThan(40); // about half of 64
  });

  it("refuses a locked or hidden layer with a hint and draws nothing", async () => {
    const locked = await setup({ ink: 2 }, (d) => void (d.layers[2] = { id: "a", name: "Top", hidden: false, locked: true }));
    locked.c.down({ x: 2, y: 2 });
    locked.c.up();
    expect(locked.hints).toEqual(["Top is locked"]);
    expect(px(locked.store, f0, "a", 2, 2)).toBe(0);
    expect(locked.commits).toHaveLength(0);
    const hidden = await setup({ ink: 2, layer: "b" }, (d) => void (d.layers[1] = { id: "b", name: "Middle", hidden: true, locked: false }));
    hidden.c.down({ x: 2, y: 2 });
    expect(hidden.hints).toEqual(["Middle is hidden"]);
  });

  it("steady smooths: 0 follows the pointer, more trails it", () => {
    const direct = createSteady(0);
    direct.start({ x: 0, y: 0 });
    expect(direct.next({ x: 10, y: 0 }).x).toBe(10);
    const steady = createSteady(10);
    steady.start({ x: 0, y: 0 });
    const x = steady.next({ x: 10, y: 0 }).x;
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(3);
  });
});

describe("line", () => {
  it("draws a straight line and Shift snaps it to 15 degrees", async () => {
    const { c, store } = await setup({ tool: "line", ink: 4, tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    c.down({ x: 1, y: 1 });
    c.move({ x: 10, y: 2 }, { shift: true });
    c.up();
    expect(px(store, f0, "a", 10, 1)).toBe(4);
    expect(px(store, f0, "a", 5, 1)).toBe(4);
    expect(px(store, f0, "a", 10, 2)).toBe(0);
  });

  it("moving the end replaces the previous preview", async () => {
    const { c, store, commits } = await setup({ tool: "line", ink: 4, tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    c.down({ x: 1, y: 1 });
    c.move({ x: 1, y: 9 });
    c.move({ x: 9, y: 1 });
    c.up();
    expect(px(store, f0, "a", 1, 8)).toBe(0);
    expect(px(store, f0, "a", 9, 1)).toBe(4);
    expect(commits).toHaveLength(1);
  });
});

describe("fill", () => {
  it("fills the area a line closes, and \"all layers\" stops at lines on other layers", async () => {
    const { c, store, commits } = await setup({ tool: "fill", ink: 5, layer: "b", fillSees: "all" });
    const top = store.peek(f0, "a");
    if (!top) throw new Error("no layer");
    for (let x = 0; x < 16; x++) top.data[5 * 16 + x] = 1; // a line across the Top layer
    c.down({ x: 3, y: 2 });
    const mid = store.peek(f0, "b");
    expect(mid?.data[2 * 16 + 3]).toBe(5);
    expect(mid?.data[8 * 16 + 3]).toBe(0); // below the line: not reached
    expect(commits).toHaveLength(1);
    expect(commits[0]?.[0]?.layer).toBe("b");
  });

  it("\"this layer\" ignores lines on other layers", async () => {
    const { c, store } = await setup({ tool: "fill", ink: 5, layer: "b", fillSees: "layer" });
    const top = store.peek(f0, "a");
    if (!top) throw new Error("no layer");
    for (let x = 0; x < 16; x++) top.data[5 * 16 + x] = 1;
    c.down({ x: 3, y: 2 });
    expect(store.peek(f0, "b")?.data[8 * 16 + 3]).toBe(5);
  });
});

describe("select", () => {
  it("lifts a rectangle, moves it, and puts it down as one patch", async () => {
    const { c, store, commits, state } = await setup({ tool: "select", ink: 2, tip: { size: 1, shape: "square", pattern: "solid", pressure: false } });
    const top = store.peek(f0, "a");
    if (!top) throw new Error("no layer");
    top.data[2 * 16 + 2] = 3;
    top.data[2 * 16 + 3] = 3;
    c.down({ x: 1, y: 1 });
    c.move({ x: 4, y: 3 });
    c.up();
    expect(state.selected).toBe(true);
    expect(c.hasSelection()).toBe(true);
    // drag the floating selection 5 px right
    c.down({ x: 2, y: 2 });
    c.move({ x: 7, y: 2 });
    c.up();
    expect(px(store, f0, "a", 2, 2)).toBe(0);
    expect(px(store, f0, "a", 7, 2)).toBe(3);
    expect(commits).toHaveLength(0); // still floating
    c.commitSelection();
    expect(state.selected).toBe(false);
    expect(commits).toHaveLength(1);
    expect(px(store, f0, "a", 7, 2)).toBe(3);
  });

  it("Esc puts everything back", async () => {
    const { c, store, commits } = await setup({ tool: "select" });
    store.peek(f0, "a")!.data[2 * 16 + 2] = 3;
    c.down({ x: 1, y: 1 });
    c.move({ x: 4, y: 3 });
    c.up();
    c.down({ x: 2, y: 2 });
    c.move({ x: 8, y: 6 });
    c.up();
    c.cancel();
    expect(px(store, f0, "a", 2, 2)).toBe(3);
    expect(px(store, f0, "a", 8, 6)).toBe(0);
    expect(commits).toHaveLength(0);
    expect(c.hasSelection()).toBe(false);
  });

  it("Delete removes the selection as one step; flip mirrors it; Alt-drag leaves a copy", async () => {
    const del = await setup({ tool: "select" });
    del.store.peek(f0, "a")!.data[2 * 16 + 2] = 3;
    del.c.down({ x: 1, y: 1 });
    del.c.move({ x: 4, y: 3 });
    del.c.up();
    del.c.deleteSelection();
    expect(px(del.store, f0, "a", 2, 2)).toBe(0);
    expect(del.commits).toHaveLength(1);

    const flip = await setup({ tool: "select" });
    flip.store.peek(f0, "a")!.data[2 * 16 + 2] = 3; // left edge of a 3-wide selection 2..4 (x 1..3 box)
    flip.c.down({ x: 2, y: 2 });
    flip.c.move({ x: 4, y: 2 });
    flip.c.up();
    flip.c.flip("h");
    expect(px(flip.store, f0, "a", 4, 2)).toBe(3);
    expect(px(flip.store, f0, "a", 2, 2)).toBe(0);

    const copy = await setup({ tool: "select" });
    copy.store.peek(f0, "a")!.data[2 * 16 + 2] = 3;
    copy.c.down({ x: 1, y: 1 });
    copy.c.move({ x: 3, y: 3 });
    copy.c.up();
    copy.c.down({ x: 2, y: 2 }, { alt: true });
    copy.c.move({ x: 9, y: 2 });
    copy.c.up();
    expect(px(copy.store, f0, "a", 2, 2)).toBe(3);
    expect(px(copy.store, f0, "a", 9, 2)).toBe(3);
  });

  it("copies the selection to the next frame in the same step", async () => {
    const { c, store, commits } = await setup({ tool: "select" });
    store.peek(f0, "a")!.data[2 * 16 + 2] = 3;
    c.down({ x: 1, y: 1 });
    c.move({ x: 3, y: 3 });
    c.up();
    await c.copyToNextFrame();
    expect(commits).toHaveLength(1);
    // the selection went down where it was (no change on this frame), and a copy landed on the next
    expect(commits[0]?.map((p) => p.frame)).toEqual(["frame001"]);
    expect(px(store, "frame001", "a", 2, 2)).toBe(3);
  });
});

describe("stamp and eyedropper", () => {
  it("a built-in stamp takes the current ink", async () => {
    const { c, store, commits } = await setup({ tool: "stamp", ink: 6 });
    c.down({ x: 8, y: 6 });
    expect(commits).toHaveLength(1);
    const b = store.peek(f0, "a");
    const inks = new Set(b ? [...b.data].filter((v) => v > 0) : []);
    expect([...inks]).toEqual([6]);
  });

  it("the eyedropper (or Alt) picks the ink under the pointer, topmost visible layer first", async () => {
    const { c, store, state } = await setup({ tool: "eyedropper" });
    store.peek(f0, "c")!.data[3 * 16 + 3] = 7;
    store.peek(f0, "a")!.data[3 * 16 + 3] = 4;
    c.down({ x: 3, y: 3 });
    c.up();
    expect(state.ink).toBe(4);
    const pen = await setup({ tool: "pen" });
    pen.store.peek(f0, "b")!.data[1 * 16 + 1] = 9;
    pen.c.down({ x: 1, y: 1 }, { alt: true });
    pen.c.up();
    expect(pen.state.ink).toBe(9);
    expect(px(pen.store, f0, "a", 1, 1)).toBe(0); // Alt picked, it didn't draw
  });
});

describe("cancel", () => {
  it("Esc during a stroke undoes what the stroke drew", async () => {
    const { c, store, commits } = await setup({ ink: 2, tip: { size: 3, shape: "round", pattern: "solid", pressure: false } });
    c.down({ x: 4, y: 4 });
    c.move({ x: 9, y: 4 });
    c.cancel();
    expect(store.peek(f0, "a")?.data.every((v) => v === 0)).toBe(true);
    expect(commits).toHaveLength(0);
  });
});

beforeEach(() => vi.clearAllMocks());
