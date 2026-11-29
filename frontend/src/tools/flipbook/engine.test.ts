import { describe, expect, it, vi } from "vitest";
import { engine } from "./engine";
import {
  createHistory,
  createInkStore,
  createSaver,
  patchFor,
} from "./engine/frames";
import { createCompositor, createPlayer, renderThumbs } from "./engine/play";
import {
  createSelectOps,
  drawSegment,
  floodFill,
  readRect,
  writeRect,
} from "./engine/raster";
import { BUILTIN_STAMPS, decodeStamp, encodeStamp } from "./engine/stamps";

const standIn = {
  drawSegment,
  floodFill,
  selectOps: createSelectOps,
  readRect,
  writeRect,
  createCompositor,
  createInkStore,
  createSaver,
  createHistory,
  patchFor,
  renderThumbs,
  createPlayer,
  BUILTIN_STAMPS,
  encodeStamp,
  decodeStamp,
};
import { blankBmp, emptyBackend } from "./testkit";
import type { InkPatch } from "@/flipbook/types";

describe("the engine adapter", () => {
  it("is the one import point and carries every piece of api.ts the studio uses", () => {
    for (const k of [
      "drawSegment",
      "floodFill",
      "selectOps",
      "readRect",
      "writeRect",
      "createCompositor",
      "createInkStore",
      "createSaver",
      "createHistory",
      "patchFor",
      "renderThumbs",
      "createPlayer",
      "BUILTIN_STAMPS",
      "encodeStamp",
      "decodeStamp",
    ] as const) {
      expect(engine[k], k).toBeDefined();
    }
  });
});

describe("the stand-in engine (until F1/F2 are wired in)", () => {
  // The adapter now points at the real engine; these pin the stand-ins kept as test fakes.
  const engine = standIn;
  it("tones are anchored to the canvas: two strokes line up", () => {
    const a = blankBmp(16, 16);
    const tip = {
      size: 4,
      shape: "square" as const,
      pattern: "tone50" as const,
      pressure: false,
    };
    engine.drawSegment(a, { x: 2, y: 2 }, { x: 2, y: 2 }, tip, 1, "pen");
    const b = blankBmp(16, 16);
    engine.drawSegment(b, { x: 2, y: 2 }, { x: 2, y: 2 }, tip, 1, "pen");
    expect([...a.data]).toEqual([...b.data]);
  });

  it("a patterned eraser makes tones by removal", () => {
    const bmp = blankBmp(8, 8);
    bmp.data.fill(1);
    engine.drawSegment(
      bmp,
      { x: 3, y: 3 },
      { x: 3, y: 3 },
      { size: 8, shape: "square", pattern: "tone50", pressure: false },
      1,
      "eraser",
    );
    const left = [...bmp.data].filter((v) => v === 1).length;
    expect(left).toBeGreaterThan(20);
    expect(left).toBeLessThan(44);
  });

  it("rotates a selection by 90 degrees exactly and back", () => {
    const ops = engine.selectOps();
    const bmp = blankBmp(8, 8);
    bmp.data[1 * 8 + 2] = 5;
    bmp.data[1 * 8 + 3] = 5;
    const sel = ops.lift(bmp, { x: 0, y: 0, w: 6, h: 4 }, true);
    if (!sel) throw new Error("no selection");
    const turned = ops.rotate(sel, 90);
    expect(turned.bmp.w).toBe(4);
    expect(turned.bmp.h).toBe(6);
    const back = ops.rotate(turned, 270);
    expect([...back.bmp.data]).toEqual([...sel.bmp.data]);
  });

  it("history keeps 200 steps and redo is cleared by a new edit", () => {
    const hist = engine.createHistory({ maxSteps: 200 });
    const op = (n: number): { kind: "ink"; patches: InkPatch[] } => ({
      kind: "ink",
      patches: [
        engine.patchFor(
          "f",
          "a",
          { x: n, y: 0, w: 1, h: 1 },
          new Uint8Array(1),
          new Uint8Array(1),
        ),
      ],
    });
    for (let i = 0; i < 250; i++) hist.push(op(i));
    let n = 0;
    while (hist.undo()) n++;
    expect(n).toBe(200);
    expect(hist.canRedo()).toBe(true);
    hist.redo();
    hist.push(op(999));
    expect(hist.canRedo()).toBe(false);
  });

  it("the ink cache loads a layer once, copies for a duplicated frame, and the saver saves dirty inks then the document", async () => {
    const backend = emptyBackend();
    const store = engine.createInkStore("p", 4, 4, backend);
    const a = await store.get("f1", "a");
    a.data[5] = 3;
    store.markDirty("f1", "a");
    await store.copy("f1", "f2", ["a"]);
    expect((await store.get("f2", "a")).data[5]).toBe(3);
    expect(backend.inks).toHaveBeenCalledTimes(1);
    const saver = engine.createSaver("p", store, backend);
    const states: string[] = [];
    saver.subscribe((s) => states.push(s));
    const doc = { version: 1 } as never;
    await saver.flush(doc, "Name");
    expect(states).toEqual(["saving", "saved"]);
    expect(backend.saveInks).toHaveBeenCalledTimes(1);
    expect(
      Object.keys(vi.mocked(backend.saveInks).mock.calls[0]?.[1] ?? {}).sort(),
    ).toEqual(["f1/a", "f2/a"]);
    expect(backend.saveDoc).toHaveBeenCalledWith("p", "Name", doc);
  });

  it("user stamps round-trip through encode and decode", () => {
    const bmp = { w: 3, h: 2, data: new Uint8Array([0, 5, 16, 1, 0, 2]) };
    expect([...engine.decodeStamp(engine.encodeStamp(bmp), 3, 2).data]).toEqual(
      [...bmp.data],
    );
    for (const s of engine.BUILTIN_STAMPS)
      expect(s.bmp.data.some((v) => v === 1)).toBe(true);
  });
});
