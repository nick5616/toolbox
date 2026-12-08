import { describe, expect, it } from "vitest";
import { BLENDSHAPE_NAMES } from "./moods";
import {
  boxIoU, classMapToRGB, clampMaxFaces, createFinder, headRegion, mapFace, mergeFaces, pasteHead, partsSize,
  sortLargest, tileRegions, type ClassMap, type FaceModel, type PartsModel, type PhotoSource, type RawFace, type Rect,
} from "./finder";
import { orderShapes } from "./shapes";
import { FACE_POINTS, type Face } from "../types";

/** A face whose points fill a box (x0..x1, y0..y1) in its run's coordinates. */
function rawBox(x0: number, y0: number, x1: number, y1: number): RawFace {
  const pts = new Float32Array(FACE_POINTS * 3);
  for (let i = 0; i < FACE_POINTS; i++) {
    pts[i * 3] = i % 2 ? x1 : x0;
    pts[i * 3 + 1] = i % 3 ? y1 : y0;
    pts[i * 3 + 2] = 0.01;
  }
  return { pts, shapes: new Float32Array(52), pose: Array(16).fill(0), score: 1 };
}

function photo(w: number, h: number, seen: Rect[] = []): PhotoSource {
  return {
    width: w,
    height: h,
    draw(region, maxSide) {
      seen.push(region);
      const k = Math.min(1, maxSide / Math.max(region.w * w, region.h * h));
      return { image: { region }, w: Math.round(region.w * w * k), h: Math.round(region.h * h * k) };
    },
  };
}

const noPng = async (rgb: Uint8Array) => rgb;

describe("mapFace", () => {
  it("maps a tile run back to the photo", () => {
    const f = mapFace(rawBox(0.2, 0.4, 0.6, 0.8), { x: 0.4, y: 0.4, w: 0.6, h: 0.6 });
    expect(f.box[0]).toBeCloseTo(0.4 + 0.2 * 0.6);
    expect(f.box[1]).toBeCloseTo(0.4 + 0.4 * 0.6);
    expect(f.box[2]).toBeCloseTo(0.4 * 0.6);
    expect(f.box[3]).toBeCloseTo(0.4 * 0.6);
    expect(f.pts[2]).toBeCloseTo(0.01 * 0.6);
  });
  it("is the identity on the whole photo", () => {
    const f = mapFace(rawBox(0.1, 0.2, 0.3, 0.5), { x: 0, y: 0, w: 1, h: 1 });
    expect(f.box[0]).toBeCloseTo(0.1);
    expect(f.box[3]).toBeCloseTo(0.3);
  });
});

describe("merging", () => {
  const face = (b: [number, number, number, number]) => ({ box: b }) as unknown as Face;
  it("IoU", () => {
    expect(boxIoU([0, 0, 1, 1], [0, 0, 1, 1])).toBe(1);
    expect(boxIoU([0, 0, 1, 1], [2, 2, 1, 1])).toBe(0);
    expect(boxIoU([0, 0, 2, 1], [1, 0, 2, 1])).toBeCloseTo(1 / 3);
  });
  it("drops duplicates at IoU >= 0.3 keeping the larger, largest first", () => {
    const big = face([0.1, 0.1, 0.3, 0.3]);
    const dup = face([0.12, 0.12, 0.2, 0.2]);
    const other = face([0.7, 0.7, 0.1, 0.1]);
    const out = mergeFaces([other, dup, big], 6);
    expect(out).toEqual([big, other]);
  });
  it("keeps boxes that overlap less than 0.3", () => {
    const a = face([0, 0, 0.4, 0.4]);
    const b = face([0.3, 0, 0.4, 0.4]);
    expect(mergeFaces([a, b], 6)).toHaveLength(2);
  });
  it("caps at maxFaces", () => {
    const fs = [0, 1, 2, 3, 4].map((i) => face([i * 0.2, 0, 0.1, 0.1 + i * 0.01]));
    const out = mergeFaces(fs, 3);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(fs[4]);
  });
  it("sorts largest first, stable", () => {
    const a = face([0, 0, 0.1, 0.1]);
    const b = face([0, 0, 0.1, 0.1]);
    const c = face([0, 0, 0.2, 0.2]);
    expect(sortLargest([a, b, c])).toEqual([c, a, b]);
  });
  it("clamps maxFaces to 1..6", () => {
    expect(clampMaxFaces(undefined)).toBe(6);
    expect(clampMaxFaces(0)).toBe(1);
    expect(clampMaxFaces(99)).toBe(6);
    expect(clampMaxFaces(3)).toBe(3);
  });
});

describe("tiles and head crops", () => {
  it("four overlapping 60 % tiles covering the photo", () => {
    const t = tileRegions();
    expect(t).toHaveLength(4);
    for (const r of t) {
      expect(r.w).toBeCloseTo(0.6);
      expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(Math.max(...t.map((r) => r.x + r.w))).toBeCloseTo(1);
  });
  it("head crop is square in pixels, 2.6 x the face, clamped inside", () => {
    const r = headRegion([0.4, 0.4, 0.1, 0.2], 2000, 1000);
    expect(r.w * 2000).toBeCloseTo(r.h * 1000);
    expect(r.h * 1000).toBeCloseTo(0.2 * 1000 * 2.6);
    const edge = headRegion([0, 0, 0.1, 0.2], 2000, 1000);
    expect(edge.x).toBe(0);
    expect(edge.y).toBe(0);
    const huge = headRegion([0, 0, 1, 1], 2000, 1000);
    expect(huge.h).toBeCloseTo(1);
    expect(huge.x + huge.w).toBeLessThanOrEqual(1 + 1e-9);
  });
  it("parts size keeps the aspect, long side <= 1024", () => {
    expect(partsSize(4000, 2000)).toEqual({ w: 1024, h: 512 });
    expect(partsSize(300, 200)).toEqual({ w: 300, h: 200 });
  });
});

describe("parts map", () => {
  const map = (w: number, h: number, c: number): ClassMap => ({ w, h, classes: new Uint8Array(w * h).fill(c) });
  it("encodes classes as R hair, G skin, B person", () => {
    const m: ClassMap = { w: 6, h: 1, classes: Uint8Array.from([0, 1, 2, 3, 4, 5]) };
    expect(Array.from(classMapToRGB(m, 6, 1))).toEqual([
      0, 0, 0, 255, 0, 255, 0, 128, 255, 0, 255, 255, 0, 0, 255, 0, 0, 255,
    ]);
  });
  it("resamples to the output size", () => {
    const rgb = classMapToRGB(map(2, 2, 1), 4, 4);
    expect(rgb).toHaveLength(48);
    expect(rgb[0]).toBe(255);
  });
  it("a head crop replaces the whole-frame result inside, with a feathered edge", () => {
    const ow = 100, oh = 100;
    const rgb = classMapToRGB(map(10, 10, 4), ow, oh); // clothes everywhere
    pasteHead(rgb, ow, oh, { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, map(8, 8, 3)); // face skin
    const px = (x: number, y: number) => Array.from(rgb.slice((y * ow + x) * 3, (y * ow + x) * 3 + 3));
    expect(px(50, 50)).toEqual([0, 255, 255]); // centre replaced
    expect(px(10, 10)).toEqual([0, 0, 255]); // outside untouched
    const edge = px(30, 50); // on the crop's border: mostly old
    expect(edge[1]).toBeLessThan(40);
    const inner = px(35, 50); // 5 px in, feather = 4.8 px
    expect(inner[1]).toBeGreaterThan(200);
    const mid = px(32, 50);
    expect(mid[1]).toBeGreaterThan(edge[1] as number);
    expect(mid[1]).toBeLessThan(inner[1] as number);
  });
  it("doesn't fade along the photo's own border", () => {
    const ow = 50, oh = 50;
    const rgb = classMapToRGB(map(5, 5, 0), ow, oh);
    pasteHead(rgb, ow, oh, { x: 0, y: 0, w: 0.5, h: 0.5 }, map(4, 4, 1));
    expect(Array.from(rgb.slice(0, 3))).toEqual([255, 0, 255]);
  });
});

describe("blendshape ordering", () => {
  it("fills the fixed order from any category order", () => {
    const cats = [
      { categoryName: "jawOpen", score: 0.7 },
      { categoryName: "_neutral", score: 0.1 },
      { categoryName: "noseSneerRight", score: 0.3 },
      { categoryName: "bogus", score: 1 },
    ];
    const s = orderShapes(cats);
    expect(BLENDSHAPE_NAMES).toHaveLength(52);
    expect(s[0]).toBeCloseTo(0.1);
    expect(s[BLENDSHAPE_NAMES.indexOf("jawOpen")]).toBeCloseTo(0.7);
    expect(s[51]).toBeCloseTo(0.3);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1.1);
  });
});

describe("createFinder", () => {
  const parts: PartsModel = { segment: () => ({ w: 4, h: 4, classes: new Uint8Array(16).fill(3) }) };

  it("finds faces on the scaled photo, largest first, capped", async () => {
    const seen: Rect[] = [];
    const faces: FaceModel = {
      detect: () => [rawBox(0.1, 0.1, 0.15, 0.15), rawBox(0.5, 0.5, 0.9, 0.9), rawBox(0.2, 0.6, 0.3, 0.7)],
    };
    const f = createFinder({ faces, parts, encodePng: noPng });
    const out = await f.find(photo(4000, 3000, seen), { maxFaces: 2 });
    expect(out.data.w).toBe(4000);
    expect(out.data.faces).toHaveLength(2);
    expect(out.data.faces[0]?.box[2]).toBeCloseTo(0.4);
    // one whole-photo run, no tiles
    expect(seen.filter((r) => r.w === 0.6)).toHaveLength(0);
  });

  it("retries on tiles when nothing is found, mapping back and merging duplicates", async () => {
    let call = 0;
    const faces: FaceModel = {
      detect: () => {
        call++;
        // call 1 is the whole photo (nothing); tile 1 (top-left) and tile 2 (top-right) see the same face
        if (call === 2) return [rawBox(0.7, 0.2, 0.9, 0.4)]; // x in photo: 0.42..0.54
        if (call === 3) return [rawBox(0.0, 0.2, 0.22 / 0.6 * 1, 0.4)]; // x in photo: 0.4 .. 0.4+0.22
        return [];
      },
    };
    const f = createFinder({ faces, parts, encodePng: noPng });
    const out = await f.find(photo(3000, 2000));
    expect(call).toBe(1 + 4 + 9); // the whole photo, 2 × 2 tiles, then 3 × 3
    expect(out.data.faces).toHaveLength(1);
  });

  it("looks again on 3 × 3 tiles when every face is small (group photos)", async () => {
    let call = 0;
    const faces: FaceModel = {
      detect: () => {
        call++;
        if (call === 1) return [rawBox(0.1, 0.1, 0.22, 0.25)]; // small (12 % wide), from the whole photo
        if (call === 2) return [rawBox(0.5, 0.5, 0.62, 0.65)]; // another face in the first tile
        return [];
      },
    };
    const out = await createFinder({ faces, parts, encodePng: noPng }).find(photo(3000, 2000));
    expect(call).toBe(1 + 9);
    expect(out.data.faces).toHaveLength(2);
  });

  it("doesn't tile when a face is big", async () => {
    let call = 0;
    const faces: FaceModel = { detect: () => (call++, [rawBox(0.3, 0.2, 0.7, 0.7)]) };
    await createFinder({ faces, parts, encodePng: noPng }).find(photo(3000, 2000));
    expect(call).toBe(1);
  });

  it("returns no faces and still a parts map when nothing is found anywhere", async () => {
    const f = createFinder({ faces: { detect: () => [] }, parts, encodePng: noPng });
    const out = await f.find(photo(100, 50));
    expect(out.data.faces).toEqual([]);
    expect(out.partsPng).toHaveLength(100 * 50 * 3);
  });

  it("runs the segmenter on the whole photo then on each head crop", async () => {
    const calls: unknown[] = [];
    const p: PartsModel = { segment: (img) => (calls.push(img), { w: 2, h: 2, classes: new Uint8Array(4) }) };
    const f = createFinder({ faces: { detect: () => [rawBox(0.4, 0.4, 0.6, 0.6)] }, parts: p, encodePng: noPng });
    await f.find(photo(2000, 1000));
    expect(calls).toHaveLength(2);
  });

  it("reports progress and honours abort", async () => {
    const fractions: number[] = [];
    const ctl = new AbortController();
    const f = createFinder({
      faces: { detect: () => (ctl.abort(), [rawBox(0.4, 0.4, 0.6, 0.6)]) },
      parts,
      encodePng: noPng,
    });
    await expect(f.find(photo(100, 100), { signal: ctl.signal, onProgress: (x) => fractions.push(x) })).rejects.toMatchObject({
      name: "AbortError",
    });
    const ok = createFinder({ faces: { detect: () => [] }, parts, encodePng: noPng });
    const seen: number[] = [];
    await ok.find(photo(100, 100), { onProgress: (x) => seen.push(x) });
    expect(seen[seen.length - 1]).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });
});
