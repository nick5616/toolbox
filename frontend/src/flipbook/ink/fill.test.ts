import { describe, expect, it } from "vitest";
import type { InkBitmap } from "../types";
import { floodFill } from "./fill";
import { newBitmap } from "./raster";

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

describe("floodFill", () => {
  it("fills a closed shape and stops at walls", () => {
    const b = from(["......", ".1111.", ".1..1.", ".1111.", "......"]);
    const r = floodFill(b, [b], 2, 2, 2, "solid");
    expect(art(b)).toEqual(["......", ".1111.", ".1221.", ".1111.", "......"]);
    expect(r).toEqual({ x: 2, y: 2, w: 2, h: 1 });
  });
  it("is 4-connected: diagonal gaps leak nothing", () => {
    const b = from([".1...", "1.1..", ".1...", "....."]);
    floodFill(b, [b], 1, 1, 3, "solid");
    expect(art(b)).toEqual([".1...", "131..", ".1...", "....."]);
  });
  it("fills the whole open area and reports its bounds", () => {
    const b = newBitmap(5, 4);
    expect(floodFill(b, [b], 0, 0, 1, "solid")).toEqual({ x: 0, y: 0, w: 5, h: 4 });
    expect(b.data.every((v) => v === 1)).toBe(true);
  });
  it("returns null when nothing changes or the seed is outside", () => {
    const b = newBitmap(3, 3);
    b.data.fill(4);
    expect(floodFill(b, [b], 1, 1, 4, "solid")).toBeNull();
    expect(floodFill(b, [b], 9, 1, 2, "solid")).toBeNull();
  });
  it("replaces an inked region (seed on ink)", () => {
    const b = from([".11.", ".11.", "...."]);
    floodFill(b, [b], 1, 0, 5, "solid");
    expect(art(b)).toEqual([".55.", ".55.", "...."]);
  });
  it("sees other layers as walls when they are in the boundary", () => {
    const top = from(["..1..", "..1..", "..1.."]);
    const under = newBitmap(5, 3);
    floodFill(under, [under, top], 0, 1, 2, "solid");
    expect(art(under)).toEqual(["22...", "22...", "22..."]);
    // Seeding on the wall's own pixel fills just that key region.
    const u2 = newBitmap(5, 3);
    floodFill(u2, [top], 2, 1, 3, "solid");
    expect(art(u2)).toEqual(["..3..", "..3..", "..3.."]);
  });
  it("only sees the target layer when asked", () => {
    const top = from(["..1.."]);
    const under = newBitmap(5, 1);
    floodFill(under, [under], 0, 0, 2, "solid");
    expect(art(under)).toEqual(["22222"]);
    expect(top.data[2]).toBe(1);
  });
  it("writes patterns anchored to the canvas and only changes cells on", () => {
    const b = newBitmap(8, 2);
    const r = floodFill(b, [b], 0, 0, 1, "tone50");
    expect(art(b)).toEqual(["1.1.1.1.", ".1.1.1.1"]);
    expect(r).toEqual({ x: 0, y: 0, w: 8, h: 2 });
  });
  it("fills big canvases without recursion limits", () => {
    const b = newBitmap(1000, 1000);
    expect(floodFill(b, [b], 500, 500, 1, "solid")).toEqual({ x: 0, y: 0, w: 1000, h: 1000 });
  });
});
