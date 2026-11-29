import { describe, expect, it } from "vitest";
import vectors from "../../../../core/testdata/flipbook-ink.json";
import { decodeInk, encodeInk, InkFormatError } from "./codec";

// Spike (b): CompressionStream("deflate") ↔ Go compress/zlib. The vectors hold
// .ink bytes Go wrote; TS must decode them, and what TS encodes must be a
// valid zlib stream (checked by decoding it again and by the header bytes; Go
// decodes TS output through the same rule in modules/flipbook, whose test
// reads `tsEncoded` below when present).

const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sha256(b: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

describe("ink codec", () => {
  it("decodes every Go-written vector to the pinned indexes and hash", async () => {
    expect(vectors.valid.length).toBeGreaterThanOrEqual(5);
    for (const v of vectors.valid) {
      const bmp = await decodeInk(b64(v.ink));
      expect(bmp.w, v.name).toBe(v.w);
      expect(bmp.h, v.name).toBe(v.h);
      expect([...bmp.data], v.name).toEqual(v.indices);
      expect(await sha256(bmp.data), v.name).toBe(v.sha256);
    }
  });

  it("round-trips through its own encoder and writes the INK1 header and a zlib stream", async () => {
    for (const v of vectors.valid) {
      const bmp = { w: v.w, h: v.h, data: Uint8Array.from(v.indices) };
      const raw = await encodeInk(bmp);
      expect(String.fromCharCode(...raw.subarray(0, 4))).toBe("INK1");
      expect(raw[4]! | (raw[5]! << 8)).toBe(v.w);
      expect(raw[6]! | (raw[7]! << 8)).toBe(v.h);
      expect(raw[8]).toBe(0);
      // RFC 1950 header: CM = 8 (deflate), and (CMF * 256 + FLG) divisible by 31.
      expect(raw[9]! & 0x0f).toBe(8);
      expect(((raw[9]! << 8) | raw[10]!) % 31).toBe(0);
      const back = await decodeInk(raw);
      expect([...back.data], v.name).toEqual(v.indices);
    }
  });

  it("refuses every invalid vector Go refuses", async () => {
    expect(vectors.invalid.length).toBeGreaterThanOrEqual(5);
    for (const v of vectors.invalid) {
      await expect(decodeInk(b64(v.ink)), v.name).rejects.toBeInstanceOf(InkFormatError);
    }
  });

  it("refuses to encode bad bitmaps", async () => {
    await expect(encodeInk({ w: 0, h: 1, data: new Uint8Array(0) })).rejects.toBeInstanceOf(InkFormatError);
    await expect(encodeInk({ w: 2, h: 2, data: new Uint8Array(3) })).rejects.toBeInstanceOf(InkFormatError);
    await expect(encodeInk({ w: 1, h: 1, data: Uint8Array.of(17) })).rejects.toBeInstanceOf(InkFormatError);
    await expect(encodeInk({ w: 1921, h: 1, data: new Uint8Array(1921) })).rejects.toBeInstanceOf(InkFormatError);
  });

  it("round-trips a full-size layer without inflating past its size", async () => {
    const w = 1920;
    const h = 1080;
    const data = new Uint8Array(w * h);
    for (let i = 0; i < data.length; i += 997) data[i] = (i % 16) + 1;
    const raw = await encodeInk({ w, h, data });
    expect(raw.length).toBeLessThan(w * h / 10);
    const back = await decodeInk(raw);
    expect(back.data.length).toBe(w * h);
    expect(back.data[997]).toBe(data[997]);
  });
});
