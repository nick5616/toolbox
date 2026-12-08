/**
 * Pass payload helpers (Wave 0, shared by compile and every glam pass): the `layer` param is a JSON string
 * (glam/types.ts *Payload). Parsing is cached per distinct string, so a pass pays for it once per look, not per
 * frame. Points travel as base64 of little-endian Float32 (x, y pairs).
 */
import { PAYLOAD_VERSION, type PassFace, type PayloadBase } from "./types";

const CACHE_MAX = 32;
const cache = new Map<string, PayloadBase | null>();

/** The payload in `layer`, or null for "{}", bad JSON or another version (the pass then draws nothing). */
export function parsePayload<T extends PayloadBase>(layer: unknown): T | null {
  if (typeof layer !== "string" || layer.length < 3) return null;
  const hit = cache.get(layer);
  if (hit !== undefined) {
    // Refresh recency.
    cache.delete(layer);
    cache.set(layer, hit);
    return hit as T | null;
  }
  let out: PayloadBase | null = null;
  try {
    const v = JSON.parse(layer) as unknown;
    if (v && typeof v === "object" && (v as PayloadBase).v === PAYLOAD_VERSION && Array.isArray((v as PayloadBase).faces)) out = v as PayloadBase;
  } catch {
    out = null;
  }
  cache.set(layer, out);
  if (cache.size > CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  return out as T | null;
}

/** Writes a payload (compile's side). */
export function payloadString(p: PayloadBase): string {
  return JSON.stringify(p);
}

/** base64 of little-endian Float32. */
export function encodeF32(v: ArrayLike<number>): string {
  const f = Float32Array.from(v);
  const bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  if (!littleEndian()) swap4(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Decodes base64 Float32; `n` (when given) must match the count. Throws on bad input. */
export function decodeF32(b64: string, n?: number): Float32Array {
  const s = atob(b64);
  if (s.length % 4 !== 0) throw new Error("not a list of 32-bit numbers");
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  if (!littleEndian()) swap4(bytes);
  const out = new Float32Array(bytes.buffer);
  if (n !== undefined && out.length !== n) throw new Error(`${out.length} numbers, want ${n}`);
  return out;
}

const pointCache = new Map<string, Float32Array>();
/** A PassFace's points (478 × 2), cached by string. */
export function facePoints(f: PassFace): Float32Array {
  let p = pointCache.get(f.pts);
  if (!p) {
    p = decodeF32(f.pts);
    pointCache.set(f.pts, p);
    if (pointCache.size > 64) {
      const first = pointCache.keys().next().value;
      if (first !== undefined) pointCache.delete(first);
    }
  }
  return p;
}

let le: boolean | null = null;
function littleEndian(): boolean {
  if (le === null) le = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  return le;
}
function swap4(b: Uint8Array): void {
  for (let i = 0; i + 3 < b.length; i += 4) {
    const a0 = b[i] as number, a1 = b[i + 1] as number;
    b[i] = b[i + 3] as number;
    b[i + 1] = b[i + 2] as number;
    b[i + 2] = a1;
    b[i + 3] = a0;
  }
}
