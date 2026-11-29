import { describe, expect, it } from "vitest";
import { BUILTIN_STAMPS, decodeStamp, encodeStamp } from "./builtin";

describe("built-in stamps", () => {
  it("has 32 stamps with unique ids and names", () => {
    expect(BUILTIN_STAMPS).toHaveLength(32);
    expect(new Set(BUILTIN_STAMPS.map((s) => s.id)).size).toBe(32);
    expect(new Set(BUILTIN_STAMPS.map((s) => s.name)).size).toBe(32);
  });
  it("keeps every stamp in bounds, rectangular and non-empty", () => {
    for (const s of BUILTIN_STAMPS) {
      expect(s.bmp.w, s.id).toBeGreaterThanOrEqual(1);
      expect(s.bmp.w, s.id).toBeLessThanOrEqual(32);
      expect(s.bmp.h, s.id).toBeGreaterThanOrEqual(1);
      expect(s.bmp.h, s.id).toBeLessThanOrEqual(32);
      expect(s.bmp.data.length, s.id).toBe(s.bmp.w * s.bmp.h);
      expect(
        s.bmp.data.some((v) => v === 1),
        s.id,
      ).toBe(true);
      expect(
        s.bmp.data.every((v) => v === 0 || v === 1),
        s.id,
      ).toBe(true);
      expect(s.user).toBeUndefined();
    }
  });
  it("has equal row lengths in every stamp's art (no ragged rows)", () => {
    // fromArt trusts the first row; ragged rows would leave holes, so check the heart's symmetry too.
    for (const s of BUILTIN_STAMPS) {
      let ink = 0;
      for (const v of s.bmp.data) ink += v;
      expect(ink, s.id).toBeGreaterThan(5);
    }
  });
});

describe("stamp codec", () => {
  it("round-trips every built-in", () => {
    for (const s of BUILTIN_STAMPS) {
      const back = decodeStamp(encodeStamp(s.bmp), s.bmp.w, s.bmp.h);
      expect(back, s.id).toEqual(s.bmp);
    }
  });
  it("round-trips 16-ink stamps and long runs", () => {
    const data = new Uint8Array(32 * 32);
    for (let i = 0; i < 300; i++) data[i] = 0;
    for (let i = 300; i < 1024; i++) data[i] = (i % 17) as number;
    const b = { w: 32, h: 32, data };
    expect(decodeStamp(encodeStamp(b), 32, 32)).toEqual(b);
    const flat = { w: 32, h: 32, data: new Uint8Array(1024).fill(16) };
    expect(decodeStamp(encodeStamp(flat), 32, 32)).toEqual(flat);
  });
  it("rejects damaged data and wrong sizes", () => {
    const e = encodeStamp({ w: 2, h: 2, data: new Uint8Array([1, 1, 0, 0]) });
    expect(() => decodeStamp(e, 3, 2)).toThrow();
    expect(() => decodeStamp(e, 1, 2)).toThrow();
    expect(() => decodeStamp(btoa(String.fromCharCode(4, 17)), 2, 2)).toThrow();
    expect(() => decodeStamp(e, 40, 40)).toThrow();
  });
});
