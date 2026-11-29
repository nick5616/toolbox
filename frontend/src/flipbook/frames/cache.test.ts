import { describe, expect, it } from "vitest";
import { encodeInk } from "../ink/codec";
import { newBitmap } from "../ink/raster";
import { createInkStore } from "./cache";
import { fakeBackend } from "./testkit";

async function inkBytes(w: number, h: number, set: Array<[number, number, number]>): Promise<Uint8Array> {
  const b = newBitmap(w, h);
  for (const [x, y, v] of set) b.data[y * w + x] = v;
  return encodeInk(b);
}

describe("createInkStore", () => {
  it("reads missing layers as empty and loaded ones as drawn", async () => {
    const be = fakeBackend({ "f1/a": await inkBytes(4, 4, [[1, 2, 5]]) });
    const s = createInkStore("p", 4, 4, be);
    const a = await s.get("f1", "a");
    expect(a.data[2 * 4 + 1]).toBe(5);
    const c = await s.get("f1", "c");
    expect(c.data.every((v) => v === 0)).toBe(true);
    expect(s.peek("f1", "a")).toBe(a);
    expect(s.peek("f2", "a")).toBeNull();
  });

  it("batches loads of one tick into one backend call and dedupes", async () => {
    const be = fakeBackend();
    const s = createInkStore("p", 4, 4, be);
    await Promise.all([s.get("f1", "a"), s.get("f1", "a"), s.get("f2", "a"), s.prefetch(["f3"], ["a", "b"])]);
    expect(be.inkCalls).toHaveLength(1);
    expect(new Set(be.inkCalls[0])).toEqual(new Set(["f1/a", "f2/a", "f3/a", "f3/b"]));
    await s.get("f1", "a");
    expect(be.inkCalls).toHaveLength(1);
  });

  it("evicts the oldest clean bitmaps within the byte budget, never dirty ones", async () => {
    const be = fakeBackend();
    const s = createInkStore("p", 10, 10, be, { budgetBytes: 250 }); // room for 2 bitmaps
    const a = await s.get("f1", "a");
    s.markDirty("f1", "a");
    a.data[0] = 3;
    await s.get("f2", "a");
    await s.get("f3", "a");
    await s.get("f4", "a");
    expect(s.decodedBytes()).toBeLessThanOrEqual(300);
    expect(s.peek("f1", "a")).toBe(a); // dirty: pinned
    expect(s.peek("f2", "a")).toBeNull();
    expect(s.peek("f4", "a")).not.toBeNull();
  });

  it("re-decodes an evicted bitmap from its packed bytes", async () => {
    const be = fakeBackend({ "f1/a": await inkBytes(10, 10, [[3, 3, 9]]) });
    const s = createInkStore("p", 10, 10, be, { budgetBytes: 100 });
    await s.get("f1", "a");
    await s.get("f2", "a"); // evicts f1/a
    expect(s.peek("f1", "a")).toBeNull();
    const calls = be.inkCalls.length;
    const again = await s.get("f1", "a");
    expect(again.data[3 * 10 + 3]).toBe(9);
    expect(be.inkCalls.length).toBe(calls); // from memory, not the backend
  });

  it("copies a frame's inks to a new frame and marks the copy dirty", async () => {
    const be = fakeBackend({ "f1/a": await inkBytes(4, 4, [[0, 0, 2]]) });
    const s = createInkStore("p", 4, 4, be);
    await s.copy("f1", "f2");
    const c = await s.get("f2", "a");
    expect(c.data[0]).toBe(2);
    expect(s.dirtyKeys()).toEqual(["f2/a"]); // blank layers aren't copied
    c.data[0] = 7;
    expect((await s.get("f1", "a")).data[0]).toBe(2); // independent
    await s.copy("f1", "f3", ["b"]);
    expect(s.dirtyKeys()).toEqual(["f2/a"]);
  });

  it("drops a frame everywhere", async () => {
    const s = createInkStore("p", 4, 4, fakeBackend());
    const b = newBitmap(4, 4);
    b.data[0] = 1;
    s.put("f1", "a", b);
    s.drop("f1");
    expect(s.dirtyKeys()).toEqual([]);
    expect(s.peek("f1", "a")).toBeNull();
    expect(s.decodedBytes()).toBe(0);
  });

  it("keeps a stroke made while saving dirty (version check)", async () => {
    const s = createInkStore("p", 4, 4, fakeBackend());
    const b = newBitmap(4, 4);
    s.put("f1", "a", b);
    const v = s.snapshot("f1/a")!.version;
    s.markDirty("f1", "a");
    s.markSaved("f1/a", v, new Uint8Array([1]));
    expect(s.dirtyKeys()).toEqual(["f1/a"]);
    s.markSaved("f1/a", s.snapshot("f1/a")!.version, new Uint8Array([1]));
    expect(s.dirtyKeys()).toEqual([]);
  });

  it("packs and restores inks (undoing a frame delete)", async () => {
    const be = fakeBackend({ "f1/a": await inkBytes(4, 4, [[1, 1, 4]]) });
    const s = createInkStore("p", 4, 4, be);
    const packed = await s.pack("f1", ["a", "b", "c"]);
    expect(Object.keys(packed)).toEqual(["f1/a"]);
    s.drop("f1");
    await s.restore(packed);
    expect((await s.get("f1", "a")).data[1 * 4 + 1]).toBe(4);
    expect(s.dirtyKeys()).toEqual(["f1/a"]);
  });

  it("rejects an ink of the wrong size", async () => {
    const be = fakeBackend({ "f1/a": await inkBytes(8, 8, []) });
    const s = createInkStore("p", 4, 4, be);
    await expect(s.get("f1", "a")).rejects.toThrow(/expected 4 x 4/);
  });
});
