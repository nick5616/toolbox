import { describe, expect, it } from "vitest";
import { decodeWavHeader, encodeWav } from "./wav";

describe("wav", () => {
  it("round-trips the header and the samples (s16le)", () => {
    const x = Float32Array.from([0, 0.5, -0.5, 1, -1, 0.25]);
    const w = encodeWav(x, 48000, 1);
    expect(w.length).toBe(44 + 12);
    const h = decodeWavHeader(w);
    expect(h).toMatchObject({ sampleRate: 48000, channels: 1, bitsPerSample: 16, frames: 6, dataOffset: 44, dataBytes: 12 });
    const v = new DataView(w.buffer);
    const back = Array.from({ length: 6 }, (_, i) => v.getInt16(44 + i * 2, true));
    expect(back).toEqual([0, 16384, -16384, 32767, -32768, 8192]);
  });

  it("writes stereo frames and a correct RIFF size", () => {
    const w = encodeWav(new Float32Array(8), 44100, 2);
    const h = decodeWavHeader(w);
    expect(h.channels).toBe(2);
    expect(h.frames).toBe(4);
    expect(new DataView(w.buffer).getUint32(4, true)).toBe(w.length - 8);
  });

  it("clips out-of-range samples", () => {
    const w = encodeWav(Float32Array.from([3, -3]), 48000, 1);
    const v = new DataView(w.buffer);
    expect(v.getInt16(44, true)).toBe(32767);
    expect(v.getInt16(46, true)).toBe(-32768);
  });

  it("skips unknown chunks before data", () => {
    const w = encodeWav(Float32Array.from([0.5, 0.5]), 48000, 1);
    const list = new Uint8Array([...new TextEncoder().encode("LIST"), 3, 0, 0, 0, 1, 2, 3, 0]);
    const out = new Uint8Array(w.length + list.length);
    out.set(w.subarray(0, 36), 0);
    out.set(list, 36);
    out.set(w.subarray(36), 36 + list.length);
    const h = decodeWavHeader(out);
    expect(h.frames).toBe(2);
    expect(h.dataOffset).toBe(44 + list.length);
  });

  const good = () => encodeWav(Float32Array.from([0, 0]), 48000, 1);
  it.each([
    ["empty", () => new Uint8Array(0)],
    ["not RIFF", () => Uint8Array.from(good(), (b, i) => (i === 0 ? 0x58 : b))],
    ["not WAVE", () => Uint8Array.from(good(), (b, i) => (i === 8 ? 0x58 : b))],
    ["no data", () => good().subarray(0, 36)],
    ["not PCM", () => Uint8Array.from(good(), (b, i) => (i === 20 ? 3 : b))],
    ["not 16-bit", () => Uint8Array.from(good(), (b, i) => (i === 34 ? 8 : b))],
  ])("refuses %s", (_n, make) => {
    expect(() => decodeWavHeader(make())).toThrow();
  });
});
