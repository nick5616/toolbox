/**
 * The `.ink` codec (SPEC §2.4), shared byte format with `modules/flipbook/
 * ink.go`: "INK1", width u16 LE, height u16 LE, flags u8 (0), then a zlib
 * (RFC 1950) stream of width × height bytes, each 0..16.
 *
 * `CompressionStream("deflate")` writes exactly that zlib format, so the two
 * sides decode each other's bytes (spike b: proven by the shared vectors in
 * `core/testdata/flipbook-ink.json`). Decoding checks every limit and never
 * inflates more than width × height bytes. Encoder output isn't compared byte
 * for byte between languages.
 */
import { MAX_INK, type InkBitmap } from "../types";

export const INK_MAGIC = "INK1";
export const INK_MAX_DIM = 1920;
export const INK_MAX_PIXELS = 2_073_600;
const HEADER = 9;

export class InkFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InkFormatError";
  }
}

function sizeOk(w: number, h: number): boolean {
  return Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= INK_MAX_DIM && h <= INK_MAX_DIM && w * h <= INK_MAX_PIXELS;
}

/** Runs bytes through a (de)compression stream, stopping once more than `limit` bytes come out. */
async function run(stream: CompressionStream | DecompressionStream, input: Uint8Array, limit: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const writing = writer
    .write(input as Uint8Array<ArrayBuffer>)
    .then(() => writer.close())
    .catch(() => undefined); // a failing stream rejects on the read side too
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  await writing;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Encodes a bitmap as `.ink` bytes. */
export async function encodeInk(b: InkBitmap): Promise<Uint8Array> {
  if (!sizeOk(b.w, b.h)) throw new InkFormatError(`Ink size ${b.w} x ${b.h} is out of range`);
  if (b.data.length !== b.w * b.h) throw new InkFormatError("Ink data doesn't match its size");
  for (let i = 0; i < b.data.length; i++) {
    if ((b.data[i] as number) > MAX_INK) throw new InkFormatError(`Ink index ${b.data[i]} is above ${MAX_INK}`);
  }
  const body = await run(new CompressionStream("deflate"), b.data, Number.MAX_SAFE_INTEGER);
  const out = new Uint8Array(HEADER + body.length);
  for (let i = 0; i < 4; i++) out[i] = INK_MAGIC.charCodeAt(i);
  out[4] = b.w & 255;
  out[5] = b.w >> 8;
  out[6] = b.h & 255;
  out[7] = b.h >> 8;
  out[8] = 0;
  out.set(body, HEADER);
  return out;
}

/** Decodes `.ink` bytes, throwing `InkFormatError` for anything damaged or out of range. */
export async function decodeInk(raw: Uint8Array): Promise<InkBitmap> {
  if (raw.length < HEADER || String.fromCharCode(raw[0] as number, raw[1] as number, raw[2] as number, raw[3] as number) !== INK_MAGIC) {
    throw new InkFormatError("Not an ink file");
  }
  const w = (raw[4] as number) | ((raw[5] as number) << 8);
  const h = (raw[6] as number) | ((raw[7] as number) << 8);
  if (!sizeOk(w, h)) throw new InkFormatError(`Ink size ${w} x ${h} is out of range`);
  if (raw[8] !== 0) throw new InkFormatError("Unknown ink flags");
  const want = w * h;
  let data: Uint8Array;
  try {
    data = await run(new DecompressionStream("deflate"), raw.subarray(HEADER), want);
  } catch (e) {
    throw new InkFormatError(`The ink data is damaged (${e instanceof Error ? e.message : "unreadable"})`);
  }
  if (data.length < want) throw new InkFormatError("The ink data is damaged or too short");
  if (data.length > want) throw new InkFormatError("The ink data is too long");
  for (let i = 0; i < want; i++) {
    if ((data[i] as number) > MAX_INK) throw new InkFormatError(`Ink index ${data[i]} is above ${MAX_INK}`);
  }
  return { w, h, data };
}
