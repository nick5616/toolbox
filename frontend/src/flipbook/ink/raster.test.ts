import { describe, expect, it } from "vitest";
import type { InkBitmap, Tip } from "../types";
import { clipRect, drawLine, drawSegment, effectiveSize, newBitmap, readRect, snapAngle, tipMask, unionRect, writeRect } from "./raster";

const tip = (size: number, o: Partial<Tip> = {}): Tip => ({ size, shape: "round", pattern: "solid", pressure: false, ...o });

function art(b: InkBitmap): string[] {
  const rows: string[] = [];
  for (let y = 0; y < b.h; y++) {
    let s = "";
    for (let x = 0; x < b.w; x++) s += b.data[y * b.w + x] === 0 ? "." : "#";
    rows.push(s);
  }
  return rows;
}
function maskArt(size: number, shape: "round" | "square"): string[] {
  const m = tipMask(size, shape);
  const rows: string[] = [];
  for (let y = 0; y < size; y++) rows.push(Array.from(m.subarray(y * size, (y + 1) * size), (v) => (v ? "#" : ".")).join(""));
  return rows;
}

describe("tips (pinned)", () => {
  it("draws the small round tips", () => {
    expect(maskArt(1, "round")).toEqual(["#"]);
    expect(maskArt(2, "round")).toEqual(["##", "##"]);
    expect(maskArt(3, "round")).toEqual(["###", "###", "###"]);
    expect(maskArt(4, "round")).toEqual([".##.", "####", "####", ".##."]);
    expect(maskArt(6, "round")).toEqual([".####.", "######", "######", "######", "######", ".####."]);
    expect(maskArt(8, "round")).toEqual(["..####..", ".######.", "########", "########", "########", "########", ".######.", "..####.."]);
  });
  it("pins the cell count at every size", () => {
    const counts = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32].map((s) => tipMask(s, "round").reduce((a, v) => a + v, 0));
    expect(counts).toEqual([1, 4, 9, 12, 32, 52, 112, 208, 448, 812]);
  });
  it("covers every cell for the square tip", () => {
    for (const s of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]) expect(tipMask(s, "square").every((v) => v === 1)).toBe(true);
  });
  it("is symmetric", () => {
    for (const s of [3, 4, 6, 8, 12, 16, 24, 32]) {
      const m = tipMask(s, "round");
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) expect(m[y * s + x]).toBe(m[(s - 1 - y) * s + (s - 1 - x)]);
    }
  });
  it("centres the tip at floor(x - d/2 + 0.5)", () => {
    const b = newBitmap(8, 8);
    const r = drawSegment(b, { x: 4, y: 4 }, { x: 4, y: 4 }, tip(4), 1, "pen");
    expect(r).toEqual({ x: 2, y: 2, w: 4, h: 4 });
    expect(art(b).slice(2, 6).map((s) => s.slice(2, 6))).toEqual([".##.", "####", "####", ".##."]);
    const c = newBitmap(8, 8);
    drawSegment(c, { x: 3, y: 3 }, { x: 3, y: 3 }, tip(3), 1, "pen");
    expect(art(c).slice(2, 5).map((s) => s.slice(2, 5))).toEqual(["###", "###", "###"]);
  });
});

describe("pressure", () => {
  it("scales between 1 and the size", () => {
    const t = tip(8, { pressure: true });
    expect(effectiveSize(t, 0)).toBe(1);
    expect(effectiveSize(t, 1)).toBe(8);
    expect(effectiveSize(t, 0.5)).toBe(5);
    expect(effectiveSize(t, undefined)).toBe(8);
    expect(effectiveSize(tip(8), 0.1)).toBe(8);
  });
});

describe("segments (pinned)", () => {
  it("draws a horizontal 1px line", () => {
    const b = newBitmap(6, 3);
    const r = drawSegment(b, { x: 0, y: 1 }, { x: 5, y: 1 }, tip(1), 3, "pen");
    expect(art(b)).toEqual(["......", "######", "......"]);
    expect(r).toEqual({ x: 0, y: 1, w: 6, h: 1 });
    expect(b.data[6]).toBe(3);
  });
  it("draws a diagonal", () => {
    const b = newBitmap(5, 5);
    drawSegment(b, { x: 0, y: 0 }, { x: 4, y: 4 }, tip(1), 1, "pen");
    expect(art(b)).toEqual(["#....", ".#...", "..#..", "...#.", "....#"]);
  });
  it("draws a shallow line one pixel per column", () => {
    const b = newBitmap(9, 3);
    drawSegment(b, { x: 0, y: 0 }, { x: 8, y: 2 }, tip(1), 1, "pen");
    expect(art(b)).toEqual(["####.....", "....####.", "........#"]);
  });
  it("clips the dirty rect to the bitmap and reports none when outside", () => {
    const b = newBitmap(10, 10);
    expect(drawSegment(b, { x: -5, y: 5 }, { x: 2, y: 5 }, tip(4), 1, "pen")).toEqual({ x: 0, y: 3, w: 4, h: 4 });
    const none = drawSegment(b, { x: 50, y: 50 }, { x: 60, y: 60 }, tip(4), 1, "pen");
    expect(none.w).toBe(0);
  });
  it("erases to 0", () => {
    const b = newBitmap(6, 1);
    b.data.fill(2);
    drawSegment(b, { x: 1, y: 0 }, { x: 3, y: 0 }, tip(1), 5, "eraser");
    expect(Array.from(b.data)).toEqual([2, 0, 0, 0, 2, 2]);
  });
  it("is deterministic", () => {
    const a = newBitmap(64, 64);
    const c = newBitmap(64, 64);
    for (const b of [a, c]) drawSegment(b, { x: 3.3, y: 60.1 }, { x: 58.7, y: 4.9 }, tip(6, { shape: "square" }), 4, "pen");
    expect(a.data).toEqual(c.data);
  });
  it("drawLine ignores pressure", () => {
    const b = newBitmap(20, 20);
    const t = tip(4, { pressure: true });
    drawLine(b, { x: 5, y: 10, pressure: 0 }, { x: 15, y: 10, pressure: 0 }, t, 1, "pen");
    expect(b.data[10 * 20 + 10]).toBe(1);
    expect(b.data[8 * 20 + 10]).toBe(1);
    const c = newBitmap(20, 20);
    drawSegment(c, { x: 5, y: 10, pressure: 0 }, { x: 15, y: 10, pressure: 0 }, t, 1, "pen");
    expect(c.data[8 * 20 + 10]).toBe(0);
  });
});

describe("patterns anchor to the canvas", () => {
  it("tone50 lines up across separate strokes and frames", () => {
    const t = tip(8, { pattern: "tone50", shape: "square" });
    const a = newBitmap(32, 32);
    const b = newBitmap(32, 32);
    drawSegment(a, { x: 12, y: 12 }, { x: 12, y: 12 }, t, 1, "pen");
    drawSegment(b, { x: 12, y: 12 }, { x: 12, y: 12 }, t, 2, "pen");
    // Overlap region (x,y in 8..15 ∩ 8..15 shifted): both frames mark the same cells.
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) if (x >= 8 && y >= 8) expect(a.data[y * 32 + x] !== 0).toBe(((x + y) & 1) === 0);
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) expect(b.data[y * 32 + x] !== 0).toBe(((x + y) & 1) === 0);
  });
  it("leaves off cells untouched and erases only on cells", () => {
    const b = newBitmap(8, 8);
    b.data.fill(7);
    drawSegment(b, { x: 4, y: 4 }, { x: 4, y: 4 }, tip(8, { shape: "square", pattern: "vlines" }), 1, "pen");
    // vlines is on where x & 7 is 0 or 4.
    expect(Array.from(b.data.subarray(0, 8))).toEqual([1, 7, 7, 7, 1, 7, 7, 7]);
    drawSegment(b, { x: 4, y: 4 }, { x: 4, y: 4 }, tip(8, { shape: "square", pattern: "vlines" }), 1, "eraser");
    expect(Array.from(b.data.subarray(0, 8))).toEqual([0, 7, 7, 7, 0, 7, 7, 7]);
  });
});

describe("rect helpers", () => {
  it("round-trips readRect and writeRect", () => {
    const b = newBitmap(10, 10);
    writeRect(b, { x: 2, y: 3, w: 3, h: 2 }, new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(Array.from(readRect(b, { x: 2, y: 3, w: 3, h: 2 }))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(b.data[3 * 10 + 2]).toBe(1);
    expect(b.data[4 * 10 + 4]).toBe(6);
  });
  it("clips and unions", () => {
    expect(clipRect({ x: -2, y: -2, w: 5, h: 5 }, 10, 10)).toEqual({ x: 0, y: 0, w: 3, h: 3 });
    expect(unionRect({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 5, w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 6, h: 6 });
    expect(unionRect({ x: 0, y: 0, w: 0, h: 0 }, { x: 5, y: 5, w: 1, h: 1 })).toEqual({ x: 5, y: 5, w: 1, h: 1 });
  });
});

describe("snapAngle", () => {
  it("snaps to multiples of 15 degrees", () => {
    expect(snapAngle({ x: 0, y: 0 }, { x: 100, y: 3 })).toEqual({ x: 100, y: 0 });
    expect(snapAngle({ x: 0, y: 0 }, { x: 3, y: 100 })).toEqual({ x: 0, y: 100 });
    expect(snapAngle({ x: 0, y: 0 }, { x: 50, y: 52 })).toEqual({ x: 51, y: 51 });
    expect(snapAngle({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
  });
});
