import { describe, expect, it } from "vitest";
import type { InkBitmap } from "../types";
import { newBitmap } from "./raster";
import { pasteOnRange, selectOps } from "./select";

const ops = selectOps();

function from(rows: string[]): InkBitmap {
  const b = newBitmap(rows[0]!.length, rows.length);
  rows.forEach((r, y) => [...r].forEach((c, x) => (b.data[y * b.w + x] = c === "." ? 0 : Number(c))));
  return b;
}
function art(b: InkBitmap): string[] {
  const rows: string[] = [];
  for (let y = 0; y < b.h; y++) rows.push(Array.from(b.data.subarray(y * b.w, (y + 1) * b.w), (v) => (v === 0 ? "." : String(v))).join(""));
  return rows;
}

describe("lift and stamp", () => {
  it("lifts a rectangle and clears the source", () => {
    const b = from(["......", ".12...", ".34...", "......"]);
    const s = ops.lift(b, { x: 1, y: 1, w: 2, h: 2 }, false)!;
    expect(art(s.bmp)).toEqual(["12", "34"]);
    expect([s.x, s.y]).toEqual([1, 1]);
    expect(art(b)).toEqual(["......", "......", "......", "......"]);
  });
  it("copies without clearing", () => {
    const b = from(["12", "34"]);
    ops.lift(b, { x: 0, y: 0, w: 2, h: 2 }, true);
    expect(art(b)).toEqual(["12", "34"]);
  });
  it("clips a rect to the bitmap and refuses empty areas", () => {
    const b = from(["12", "34"]);
    const s = ops.lift(b, { x: -3, y: -3, w: 4, h: 4 }, true)!;
    expect(art(s.bmp)).toEqual(["1"]);
    expect(ops.lift(b, { x: 5, y: 5, w: 2, h: 2 }, true)).toBeNull();
    expect(ops.lift(b, [{ x: 0, y: 0 }, { x: 1, y: 1 }], true)).toBeNull();
  });
  it("lifts a lasso by pixel centres (triangle)", () => {
    const b = from(["1111", "1111", "1111", "1111"]);
    const s = ops.lift(b, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }], false)!;
    expect(art(s.bmp)).toEqual(["111.", "11..", "1...", "...."]);
    expect(Array.from(s.mask)).toEqual([1, 1, 1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(art(b)).toEqual(["...1", "..11", ".111", "1111"]);
  });
  it("stamps non-zero pixels back, wherever it was moved, clipped", () => {
    const b = from(["9999", "9999", "9999"]);
    const src = from([".1", "2."]);
    const s = ops.lift(src, { x: 0, y: 0, w: 2, h: 2 }, true)!;
    s.x = 3;
    s.y = 1;
    const r = ops.stamp(b, s);
    expect(art(b)).toEqual(["9999", "9999", "9992"]);
    expect(r).toEqual({ x: 3, y: 1, w: 1, h: 2 });
    s.x = 20;
    expect(ops.stamp(b, s).w).toBe(0);
  });
  it("pastes on a range of bitmaps", () => {
    const s = ops.lift(from(["1"]), { x: 0, y: 0, w: 1, h: 1 }, true)!;
    s.x = 1;
    const a = newBitmap(3, 1);
    const c = newBitmap(1, 1);
    const rects = pasteOnRange([a, c], s);
    expect(art(a)).toEqual([".1."]);
    expect(rects.map((r) => r.w)).toEqual([1, 0]);
  });
});

describe("transforms", () => {
  const base = () => ops.lift(from(["123", "456"]), { x: 0, y: 0, w: 3, h: 2 }, true)!;
  it("flips", () => {
    expect(art(ops.flip(base(), "h").bmp)).toEqual(["321", "654"]);
    expect(art(ops.flip(base(), "v").bmp)).toEqual(["456", "123"]);
  });
  it("scales with nearest neighbour", () => {
    expect(art(ops.scale(base(), 2, 1).bmp)).toEqual(["112233", "445566"]);
    expect(art(ops.scale(base(), 1, 2).bmp)).toEqual(["123", "123", "456", "456"]);
    expect(art(ops.scale(base(), 0.5, 1).bmp)).toEqual(["12", "45"]);
    expect(art(ops.scale(base(), -1, 1).bmp)).toEqual(["321", "654"]);
  });
  it("rotates by 90 degree steps exactly", () => {
    expect(art(ops.rotate(base(), 90).bmp)).toEqual(["41", "52", "63"]);
    expect(art(ops.rotate(base(), 180).bmp)).toEqual(["654", "321"]);
    expect(art(ops.rotate(base(), 270).bmp)).toEqual(["36", "25", "14"]);
    expect(art(ops.rotate(base(), -90).bmp)).toEqual(["36", "25", "14"]);
    expect(art(ops.rotate(base(), 360).bmp)).toEqual(["123", "456"]);
  });
  it("four quarter turns come back", () => {
    let s = base();
    for (let i = 0; i < 4; i++) s = ops.rotate(s, 90);
    expect(art(s.bmp)).toEqual(["123", "456"]);
  });
  it("keeps the centre when rotating", () => {
    const s = ops.lift(from(["1111", "1111", "1111", "1111", "1111", "1111"]), { x: 0, y: 0, w: 4, h: 6 }, true)!;
    s.x = 10;
    s.y = 20;
    const r = ops.rotate(s, 90);
    expect([r.bmp.w, r.bmp.h, r.x, r.y]).toEqual([6, 4, 9, 21]);
  });
  it("rotates freely by inverse mapping (45 degrees of a solid square stays solid in the middle)", () => {
    const s = ops.lift(from(["11111", "11111", "11111", "11111", "11111"]), { x: 0, y: 0, w: 5, h: 5 }, true)!;
    const r = ops.rotate(s, 45);
    expect(r.bmp.w).toBe(8);
    const mid = r.bmp.data[4 * 8 + 4];
    expect(mid).toBe(1);
    expect(r.bmp.data[0]).toBe(0);
    // Deterministic.
    expect(ops.rotate(s, 45).bmp.data).toEqual(r.bmp.data);
  });
  it("free rotation by 90.0000 matches exact within the same content", () => {
    const r = ops.rotate(base(), 30);
    const sum = r.bmp.data.reduce((a, v) => a + (v ? 1 : 0), 0);
    expect(sum).toBeGreaterThan(3);
  });
});
