import { describe, expect, it } from "vitest";
import { createStrokeRecorder } from "../history";
import { decodeInk, encodeInk } from "./codec";
import { floodFill } from "./fill";
import { drawSegment, newBitmap, segmentBounds } from "./raster";
import type { Tip } from "../types";

// Loose bounds (they only catch an accidental O(canvas) step per stroke); the real
// numbers are printed so a slow run is easy to read.
const W = 1920;
const H = 1080;
const now = (): number => performance.now();

describe("ink engine timings at 1920 x 1080", () => {
  it("a stroke segment plus its undo record costs far less than a frame", () => {
    const bmp = newBitmap(W, H);
    const tip: Tip = { size: 32, shape: "round", pattern: "tone50", pressure: false };
    const rec = createStrokeRecorder(bmp);
    let at = { x: 100, y: 100 };
    const t0 = now();
    let worst = 0;
    const times: number[] = [];
    for (let i = 1; i <= 200; i++) {
      const to = { x: 100 + i * 8, y: 100 + Math.round(Math.sin(i / 10) * 200) + 300 };
      const s = now();
      rec.prepare(segmentBounds(at, to, tip));
      drawSegment(bmp, at, to, tip, 3, "pen");
      const d = now() - s;
      times.push(d);
      worst = Math.max(worst, d);
      at = to;
    }
    const total = now() - t0;
    const patch = rec.finish("f", "a");
    console.log(`stroke: 200 segments of a 32 px tip: ${total.toFixed(1)} ms total, worst segment ${worst.toFixed(2)} ms`);
    expect(patch).not.toBeNull();
    // The 95th percentile, not the worst: a GC pause or a busy CI box can make
    // any single segment slow, which says nothing about the engine.
    const p95 = [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? 0;
    expect(p95).toBeLessThan(16);
  });

  it("encodes and decodes a full-HD ink, and fills the whole canvas", async () => {
    const bmp = newBitmap(W, H);
    for (let i = 0; i < 5000; i++) bmp.data[(i * 7919) % (W * H)] = 1 + (i % 16);
    let t = now();
    const raw = await encodeInk(bmp);
    const enc = now() - t;
    t = now();
    const back = await decodeInk(raw);
    const dec = now() - t;
    expect(back.data).toEqual(bmp.data);
    const blank = newBitmap(W, H);
    t = now();
    floodFill(blank, [blank], 10, 10, 2, "solid");
    const fill = now() - t;
    console.log(`1080p ink: encode ${enc.toFixed(1)} ms (${raw.length} bytes), decode ${dec.toFixed(1)} ms, full fill ${fill.toFixed(1)} ms`);
    expect(dec).toBeLessThan(200);
    expect(fill).toBeLessThan(500);
  });
});
