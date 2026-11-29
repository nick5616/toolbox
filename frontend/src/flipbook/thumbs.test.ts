import { describe, expect, it } from "vitest";
import { createInkStore } from "./frames/cache";
import { fakeBackend, makeDoc } from "./frames/testkit";
import { newBitmap } from "./ink/raster";
import { coverFrame, createRenderThumbs, reelIndexes, type ThumbCanvas, type ThumbDeps } from "./thumbs";

interface Fake extends ThumbCanvas {
  w: number;
  h: number;
  blocks: Array<{ rgba: Uint8ClampedArray; w: number; h: number; x: number; y: number }>;
}

function deps() {
  const canvases: Fake[] = [];
  const d: ThumbDeps = {
    createCanvas(w, h) {
      const c: Fake = {
        w,
        h,
        blocks: [],
        putRGBA(rgba, rw, rh, x, y) {
          c.blocks.push({ rgba, w: rw, h: rh, x, y });
        },
        toDataURL: (type, q) => `data:${type};q=${q};${w}x${h}`,
      };
      canvases.push(c);
      return c;
    },
  };
  return { d, canvases };
}

const pixel = (b: { rgba: Uint8ClampedArray; w: number }, x: number, y: number): number[] => Array.from(b.rgba.subarray((y * b.w + x) * 4, (y * b.w + x) * 4 + 4));

describe("reelIndexes", () => {
  it("shows all frames up to 16 and spreads more evenly", () => {
    expect(reelIndexes(0)).toEqual([]);
    expect(reelIndexes(3)).toEqual([0, 1, 2]);
    expect(reelIndexes(16)).toHaveLength(16);
    const many = reelIndexes(999);
    expect(many).toHaveLength(16);
    expect(many[0]).toBe(0);
    expect(many[15]).toBe(998);
    expect([...many].sort((a, b) => a - b)).toEqual(many);
  });
});

describe("renderThumbs", () => {
  it("makes a cover of at most 512 px and a one-row reel of 160 px frames", async () => {
    const doc = makeDoc(1920, 1080, ["f1", "f2", "f3"]);
    const store = createInkStore("p", 1920, 1080, fakeBackend());
    const { d, canvases } = deps();
    const out = await createRenderThumbs(d)(doc, store, async () => null);
    expect(out.thumb).toBe("data:image/jpeg;q=0.85;512x288");
    expect(out.reel).toBe("data:image/jpeg;q=0.8;480x90");
    expect(canvases.map((c) => [c.w, c.h])).toEqual([
      [512, 288],
      [480, 90],
    ]);
    expect(canvases[1]!.blocks.map((b) => b.x)).toEqual([0, 160, 320]);
  });

  it("never upscales small flipbooks", async () => {
    const doc = makeDoc(64, 48, ["f1"]);
    const store = createInkStore("p", 64, 48, fakeBackend());
    const { d, canvases } = deps();
    await createRenderThumbs(d)(doc, store, async () => null);
    expect([canvases[0]!.w, canvases[0]!.h]).toEqual([64, 48]);
    expect([canvases[1]!.w, canvases[1]!.h]).toEqual([64, 48]);
  });

  it("draws paper, then the inks of visible layers, and skips hidden layers", async () => {
    const doc = makeDoc(8, 8, ["f1", "f2"]);
    doc.frames[0]!.inked = ["a", "c"];
    doc.layers[0]!.hidden = true; // layer "c"
    doc.frames[1]!.paper = "#000000";
    const store = createInkStore("p", 8, 8, fakeBackend());
    const top = newBitmap(8, 8);
    top.data[0] = 2;
    const back = newBitmap(8, 8);
    back.data[7] = 3;
    store.put("f1", "a", top);
    store.put("f1", "c", back);
    const { d, canvases } = deps();
    await createRenderThumbs(d)(doc, store, async () => null);
    const cover = canvases[0]!.blocks[0]!;
    expect(pixel(cover, 0, 0)).toEqual([...hexOf(doc.inks[1]!), 255]);
    expect(pixel(cover, 7, 0)).toEqual([...hexOf(doc.paper), 255]); // hidden layer
    const second = canvases[1]!.blocks[1]!;
    expect(pixel(second, 3, 3)).toEqual([0, 0, 0, 255]); // the frame's own paper
  });

  it("uses the photo as the backdrop and the cover frame named by the document", async () => {
    const doc = makeDoc(4, 4, ["f1", "f2"]);
    doc.cover = "f2";
    doc.frames[1]!.photo = "ph";
    expect(coverFrame(doc)?.id).toBe("f2");
    const px = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) px.set([10, 20, 30, 255], i * 4);
    const store = createInkStore("p", 4, 4, fakeBackend());
    const { d, canvases } = deps();
    await createRenderThumbs(d)(doc, store, async (id) => (id === "ph" ? ({ w: 4, h: 4, data: px } as unknown as ImageBitmap) : null));
    expect(pixel(canvases[0]!.blocks[0]!, 1, 1)).toEqual([10, 20, 30, 255]);
  });

  it("falls back to the first frame when the cover names nothing", () => {
    const doc = makeDoc(4, 4, ["f1", "f2"]);
    doc.cover = "nope";
    expect(coverFrame(doc)?.id).toBe("f1");
    doc.frames = [];
    expect(coverFrame(doc)).toBeUndefined();
  });
});

function hexOf(h: string): number[] {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
