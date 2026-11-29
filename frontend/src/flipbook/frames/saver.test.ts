import { describe, expect, it } from "vitest";
import type { SaveStatus } from "../api";
import { decodeInk } from "../ink/codec";
import { newBitmap } from "../ink/raster";
import { createInkStore } from "./cache";
import { fromBase64 } from "./base64";
import { createSaver, type SavedRevs } from "./saver";
import { fakeBackend, fakeClock, idle, makeDoc } from "./testkit";

function setup(frames = ["f1", "f2"], w = 8, h = 8) {
  const be = fakeBackend();
  const store = createInkStore("p", w, h, be);
  const doc = makeDoc(w, h, frames);
  return { be, store, doc };
}
function draw(store: ReturnType<typeof createInkStore>, frame: string, layer: "a" | "b" | "c", v = 1) {
  const b = newBitmap(store.width, store.height);
  b.data[0] = v;
  store.put(frame, layer, b);
}

describe("createSaver", () => {
  it("saves dirty inks, bumps revs, updates inked, then saves the doc", async () => {
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be);
    const seen: SavedRevs[] = [];
    saver.onSaved((r) => seen.push(r));
    draw(store, "f1", "a");
    draw(store, "f1", "c", 2);
    await saver.flush(doc, "Name");
    expect(Object.keys(be.saveCalls[0] ?? {}).sort()).toEqual(["f1/a", "f1/c"]);
    const f1 = doc.frames[0]!;
    expect(f1.rev).toBe(1); // once per flush, not once per layer
    expect(f1.inked).toEqual(["c", "a"]);
    expect(doc.frames[1]!.rev).toBe(0);
    expect(be.docs).toHaveLength(1);
    expect(be.docs[0]!.name).toBe("Name");
    expect(be.docs[0]!.doc.frames[0]!.rev).toBe(1);
    expect(seen).toEqual([{ f1: { rev: 1, inked: ["c", "a"] } }]);
    expect(store.dirtyKeys()).toEqual([]);
    const stored = await decodeInk(fromBase64(be.files.get("f1/a")!));
    expect(stored.data[0]).toBe(1);
    expect(saver.status).toBe("saved");
  });

  it("deletes the file of a layer that was cleared and drops it from inked", async () => {
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be);
    draw(store, "f1", "a");
    await saver.flush(doc, "N");
    store.peek("f1", "a")!.data.fill(0);
    store.markDirty("f1", "a");
    await saver.flush(doc, "N");
    expect(be.files.has("f1/a")).toBe(false);
    expect(doc.frames[0]!.inked).toEqual([]);
    expect(doc.frames[0]!.rev).toBe(2);
  });

  it("splits inks into batches of at most the byte limit, then saves the doc once", async () => {
    const { be, store, doc } = setup(["f1", "f2", "f3"]);
    const saver = createSaver("p", store, be, { batchBytes: 1 });
    for (const f of ["f1", "f2", "f3"]) draw(store, f, "a");
    await saver.flush(doc, "N");
    expect(be.saveCalls).toHaveLength(3);
    expect(be.docs).toHaveLength(1);
    expect(doc.frames.map((f) => f.rev)).toEqual([1, 1, 1]);
  });

  it("ignores dirty inks of frames no longer in the document", async () => {
    const { be, store, doc } = setup(["f1"]);
    const saver = createSaver("p", store, be);
    draw(store, "gone", "a");
    await saver.flush(doc, "N");
    expect(be.saveCalls).toHaveLength(0);
    expect(store.dirtyKeys()).toEqual([]);
    expect(be.docs).toHaveLength(1);
  });

  it("debounces autosave by 1.5 s", async () => {
    const clock = fakeClock();
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be, clock);
    draw(store, "f1", "a");
    saver.schedule(doc, "N");
    clock.advance(1000);
    saver.schedule(doc, "N");
    clock.advance(1400);
    await idle();
    expect(be.docs).toHaveLength(0);
    clock.advance(100);
    await idle();
    expect(be.docs).toHaveLength(1);
    expect(saver.pending()).toBe(false);
  });

  it("keeps everything on failure, reports retrying, retries every 10 s and recovers", async () => {
    const clock = fakeClock();
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be, clock);
    const statuses: SaveStatus[] = [];
    saver.subscribe((s) => statuses.push(s));
    draw(store, "f1", "a");
    be.failSaves = 2;
    await expect(saver.flush(doc, "N")).rejects.toThrow("disk full");
    expect(saver.status).toBe("retrying");
    expect(store.dirtyKeys()).toEqual(["f1/a"]);
    expect(doc.frames[0]!.rev).toBe(0);
    clock.advance(9_999);
    await idle();
    expect(be.saveCalls).toHaveLength(0);
    clock.advance(1); // second failure
    await idle();
    expect(saver.status).toBe("retrying");
    expect(store.dirtyKeys()).toEqual(["f1/a"]);
    clock.advance(10_000);
    await idle();
    expect(saver.status).toBe("saved");
    expect(store.dirtyKeys()).toEqual([]);
    expect(be.docs).toHaveLength(1);
    expect(doc.frames[0]!.rev).toBe(1);
    expect(statuses).toContain("retrying");
    expect(statuses[statuses.length - 1]).toBe("saved");
  });

  it("retries only the document when its save failed after the inks were stored (no double bump)", async () => {
    const clock = fakeClock();
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be, clock);
    draw(store, "f1", "a");
    const real = be.saveDoc;
    let fail = true;
    be.saveDoc = async (p, n, d) => {
      if (fail) {
        fail = false;
        throw new Error("no doc");
      }
      return real(p, n, d);
    };
    await expect(saver.flush(doc, "N")).rejects.toThrow();
    expect(doc.frames[0]!.rev).toBe(1);
    clock.advance(10_000);
    await idle();
    expect(doc.frames[0]!.rev).toBe(1);
    expect(be.docs).toHaveLength(1);
    expect(saver.status).toBe("saved");
  });

  it("re-schedules strokes made while saving", async () => {
    const clock = fakeClock();
    const { be, store, doc } = setup();
    const saver = createSaver("p", store, be, clock);
    draw(store, "f1", "a");
    const realSave = be.saveInks;
    be.saveInks = async (p, i) => {
      // A stroke lands while the batch is in flight.
      store.peek("f1", "a")!.data[1] = 3;
      store.markDirty("f1", "a");
      return realSave(p, i);
    };
    await saver.flush(doc, "N");
    expect(store.dirtyKeys()).toEqual(["f1/a"]);
    be.saveInks = realSave;
    clock.advance(1500);
    await idle();
    expect(store.dirtyKeys()).toEqual([]);
    expect(doc.frames[0]!.rev).toBe(2);
  });
});
