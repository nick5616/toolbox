import { describe, expect, it } from "vitest";
import { makeDoc } from "../sound/testing";
import { DEFAULT_CHOICE, autoScale, formatLength, needsFFmpeg, padTo, predict, rangeOf, type ExportChoice } from "./exportPlan";

const c = (over: Partial<ExportChoice>): ExportChoice => ({ ...DEFAULT_CHOICE, ...over });

describe("export plan", () => {
  it("auto scale: MP4 fits 1920×1080, GIF fits 640 px, the rest are 1", () => {
    expect(autoScale("mp4", 640, 480)).toBe(2); // 1080/480 = 2.25
    expect(autoScale("mp4", 320, 240)).toBe(4);
    expect(autoScale("mp4", 1920, 1080)).toBe(1);
    expect(autoScale("mp4", 64, 64)).toBe(8); // capped at 8
    expect(autoScale("gif", 320, 240)).toBe(2);
    expect(autoScale("gif", 640, 480)).toBe(1);
    expect(autoScale("gif", 1280, 720)).toBe(1); // min 1
    expect(autoScale("png-zip", 320, 240)).toBe(1);
    expect(autoScale("sheet", 320, 240)).toBe(1);
  });

  it("pads to a ratio and never shrinks", () => {
    expect(padTo(1280, 960, "16:9")).toEqual({ w: 1707, h: 960 });
    expect(padTo(1920, 1080, "16:9")).toEqual({ w: 1920, h: 1080 });
    expect(padTo(640, 480, "1:1")).toEqual({ w: 640, h: 640 });
    expect(padTo(640, 480, "")).toEqual({ w: 640, h: 480 });
  });

  it("clamps the range", () => {
    const d = makeDoc(10);
    expect(rangeOf(d, { from: 0, to: -1 })).toEqual({ first: 0, last: 9 });
    expect(rangeOf(d, { from: 3, to: 5 })).toEqual({ first: 3, last: 5 });
    expect(rangeOf(d, { from: 20, to: 2 })).toEqual({ first: 9, last: 9 });
    expect(rangeOf(d, { from: 6, to: 2 })).toEqual({ first: 6, last: 6 });
  });

  it("predicts an MP4's pixels and length, with loops and holds", () => {
    // 640×480 at auto ×2 = 1280×960; 8 fps; frames 0 and 1 hold 2 → (2+2+1+1) = 6 ticks = 750 ms
    const d = makeDoc(4);
    d.frames[0]!.hold = 2;
    d.frames[1]!.hold = 2;
    const p = predict(d, c({ loops: 2 }));
    expect(p).toMatchObject({ frames: 4, scale: 2, width: 1280, height: 960, ms: 1500 });
    expect(p.text).toBe("1280 × 960 px · 1.5 s · 4 frames");
  });

  it("MP4 sizes are even, also after padding", () => {
    const d = makeDoc(2, { width: 321, height: 241 });
    const p = predict(d, c({ scale: 1 }));
    expect(p.width % 2).toBe(0);
    expect(p.height % 2).toBe(0);
    const q = predict(makeDoc(2), c({ scale: 2, pad: "9:16" }));
    expect(q.height / q.width).toBeGreaterThanOrEqual(16 / 9 - 0.01);
  });

  it("a range changes the frames and the length", () => {
    const p = predict(makeDoc(10), c({ from: 2, to: 5 }));
    expect(p.frames).toBe(4);
    expect(p.ms).toBe(500);
  });

  it("sprite sheets are a grid and PNG zips say each frame's size", () => {
    const sheet = predict(makeDoc(5, { width: 100, height: 80 }), c({ format: "sheet" })); // 3 cols × 2 rows
    expect(sheet).toMatchObject({ width: 300, height: 160 });
    expect(sheet.text).toBe("300 × 160 px · 5 frames");
    const zip = predict(makeDoc(3, { width: 100, height: 80 }), c({ format: "png-zip", scale: 3 }));
    expect(zip.text).toBe("300 × 240 px · 3 frames · each 300 × 240 px");
  });

  it("a flipbook file has no pixel size", () => {
    expect(predict(makeDoc(3), c({ format: "flipbook" })).text).toBe("3 frames");
  });

  it("GIF length is one pass, loops ignored", () => {
    const p = predict(makeDoc(8), c({ format: "gif", loops: 5 }));
    expect(p.ms).toBe(1000);
    expect(p.text).toBe("640 × 480 px · 1.0 s · 8 frames");
  });

  it("formats lengths", () => {
    expect(formatLength(1500)).toBe("1.5 s");
    expect(formatLength(65_000)).toBe("1:05");
  });

  it("only MP4 and a GIF with photos in range need FFmpeg", () => {
    const d = makeDoc(4);
    d.frames[3]!.photo = "photo001";
    expect(needsFFmpeg(d, c({ format: "mp4" }))).toBe(true);
    expect(needsFFmpeg(d, c({ format: "gif" }))).toBe(true);
    expect(needsFFmpeg(d, c({ format: "gif", from: 0, to: 2 }))).toBe(false); // the photo frame is out of range
    expect(needsFFmpeg(makeDoc(4), c({ format: "gif" }))).toBe(false);
    for (const format of ["png-zip", "sheet", "flipbook"] as const) expect(needsFFmpeg(d, c({ format }))).toBe(false);
  });
});
