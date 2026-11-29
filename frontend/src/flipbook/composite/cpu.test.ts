import { describe, expect, it } from "vitest";
import vectors from "../../../../core/testdata/flipbook-composite.json";
import type { ComposeFrame, LayerId, OnionFrames, PhotoPixels } from "../types";
import { PENCIL_BOX } from "../palettes";
import { compositeDesk, compositeFrame, createCpuCompositor, onionAlpha, parseHex, scaleNearest } from "./cpu";

async function sha256(b: Uint8ClampedArray): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", b as Uint8ClampedArray<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const hex = (px: Uint8ClampedArray, w: number, x: number, y: number): string => {
  const o = (y * w + x) * 4;
  return "#" + [0, 1, 2, 3].map((i) => (px[o + i] as number).toString(16).padStart(2, "0")).join("");
};

function frameOf(c: (typeof vectors.cases)[number]): ComposeFrame {
  return {
    id: "f",
    rev: 0,
    paper: c.framePaper || c.paper,
    photo: null,
    guide: null,
    guideOpacity: 0,
    layers: c.layers.map((l) => ({ id: l.id as LayerId, hidden: l.hidden, bitmap: l.indices ? { w: c.w, h: c.h, data: Uint8Array.from(l.indices) } : null })),
  };
}

describe("exact composite (vectors shared with Go)", () => {
  expect(vectors.cases.length).toBeGreaterThanOrEqual(5);
  it.each(vectors.cases.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    const px = compositeFrame(c.w, c.h, c.inks, frameOf(c));
    expect(await sha256(px)).toBe(c.sha256);
    for (const s of c.spots) expect(hex(px, c.w, s.x, s.y), `(${s.x},${s.y})`).toBe(s.rgba);
  });
});

describe("composite rule", () => {
  const w = 64;
  const h = 64;
  const bmp = (fill: (x: number, y: number) => number) => {
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = fill(x, y);
    return { w, h, data };
  };
  const base: ComposeFrame = { id: "f", rev: 0, paper: "#ffffff", photo: null, guide: null, guideOpacity: 0, layers: [] };

  it("a photo is the backdrop and ink replaces its pixels", () => {
    const photo: PhotoPixels = { w, h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : 100)) };
    const f: ComposeFrame = { ...base, photo, layers: [{ id: "a", hidden: false, bitmap: bmp((x, y) => (x === 1 && y === 1 ? 2 : 0)) }] };
    const px = compositeFrame(w, h, PENCIL_BOX, f);
    expect(hex(px, w, 0, 0)).toBe("#646464ff");
    expect(hex(px, w, 1, 1)).toBe("#e5533dff");
  });

  it("hidden layers draw nothing and upper layers cover lower ones", () => {
    const f: ComposeFrame = {
      ...base,
      layers: [
        { id: "c", hidden: false, bitmap: bmp(() => 1) },
        { id: "b", hidden: true, bitmap: bmp(() => 2) },
        { id: "a", hidden: false, bitmap: bmp((x) => (x === 0 ? 3 : 0)) },
      ],
    };
    const px = compositeFrame(w, h, PENCIL_BOX, f);
    expect(hex(px, w, 0, 0)).toBe("#2f5fd0ff"); // top layer ink 3
    expect(hex(px, w, 5, 0)).toBe("#2a2a2eff"); // bottom layer ink 1, the hidden middle skipped
  });

  it("onion skin and guides are Desk-only: the Stage composite ignores them", () => {
    const ghost: ComposeFrame = { ...base, layers: [{ id: "a", hidden: false, bitmap: bmp(() => 2) }] };
    const onion: OnionFrames = { frames: [{ frame: ghost, side: "before", distance: 1 }], opacity: 0.5, tint: false, photos: false };
    const guide: PhotoPixels = { w, h, data: new Uint8ClampedArray(w * h * 4).fill(0) };
    const f: ComposeFrame = { ...base, guide, guideOpacity: 1 };
    const stage = compositeFrame(w, h, PENCIL_BOX, f);
    expect(hex(stage, w, 3, 3)).toBe("#ffffffff");
    const desk = compositeDesk(w, h, PENCIL_BOX, f, onion);
    expect(hex(desk, w, 3, 3)).not.toBe("#ffffffff");
  });

  it("the Desk draws the current frame's ink exactly on top of the ghosts", () => {
    const ghost: ComposeFrame = { ...base, layers: [{ id: "a", hidden: false, bitmap: bmp(() => 2) }] };
    const onion: OnionFrames = { frames: [{ frame: ghost, side: "after", distance: 1 }], opacity: 0.4, tint: true, photos: false };
    const f: ComposeFrame = { ...base, layers: [{ id: "a", hidden: false, bitmap: bmp((x) => (x === 2 ? 3 : 0)) }] };
    const desk = compositeDesk(w, h, PENCIL_BOX, f, onion);
    expect(hex(desk, w, 2, 0)).toBe("#2f5fd0ff");
    const ghostPx = hex(desk, w, 9, 0);
    expect(ghostPx).not.toBe("#ffffffff");
    expect(ghostPx).not.toBe("#e5533dff"); // a ghost, not full strength
  });

  it("onion strength falls off with distance", () => {
    expect(onionAlpha(0.6, 1)).toBeCloseTo(0.6);
    expect(onionAlpha(0.6, 2)).toBeCloseTo(0.3);
    expect(onionAlpha(2, 1)).toBe(1);
    expect(onionAlpha(-1, 1)).toBe(0);
  });

  it("parses colours like Go (bad ones are black)", () => {
    expect(parseHex("#f6f1e3")).toEqual([0xf6, 0xf1, 0xe3]);
    expect(parseHex("#F6F1E3")).toEqual([0xf6, 0xf1, 0xe3]);
    expect(parseHex("cream")).toEqual([0, 0, 0]);
  });

  it("scales thumbnails with nearest neighbour", () => {
    const src = new Uint8ClampedArray([10, 0, 0, 255, 20, 0, 0, 255, 30, 0, 0, 255, 40, 0, 0, 255]);
    const out = scaleNearest(src, 2, 2, 1, 1);
    expect([...out]).toEqual([10, 0, 0, 255]);
    expect(scaleNearest(src, 2, 2, 4, 4).length).toBe(64);
  });
});

describe("createCpuCompositor", () => {
  it("draws the Stage exactly and the Desk with onion, through the present hook", () => {
    const shown: Array<{ target: string; px: Uint8ClampedArray }> = [];
    const comp = createCpuCompositor({ width: 64, height: 64, present: (target, px) => shown.push({ target, px }) });
    comp.setPalette("#f6f1e3", PENCIL_BOX);
    const f: ComposeFrame = { id: "f", rev: 1, paper: "", photo: null, guide: null, guideOpacity: 0, layers: [] };
    comp.drawFrame("stage", f);
    comp.drawFrame("desk", f);
    expect(shown.map((s) => s.target)).toEqual(["stage", "desk"]);
    expect(hex(shown[0]!.px, 64, 0, 0)).toBe("#f6f1e3ff"); // the document paper when the frame has none
    comp.uploadRect("f", "a", { w: 1, h: 1, data: new Uint8Array(1) }, 0, 0, 1, 1); // a no-op on CPU
    comp.dispose();
    comp.drawFrame("stage", f);
    expect(shown).toHaveLength(2);
  });
});
