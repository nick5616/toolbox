/** Base64 <-> bytes for terminal streams (SPEC §9.3). Pure; no DOM beyond atob/btoa/TextDecoder. */

/** Decodes base64 to bytes. Whitespace is ignored; invalid input yields an empty array. */
export function base64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  try {
    const bin = atob(b64.replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

/** Encodes bytes as base64 (chunked, so long inputs don't overflow the argument limit). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

/** Encodes a string (what the user typed) as UTF-8 base64 for PtyWrite. */
export function textToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

/**
 * A decoder that keeps a multi-byte character split across two chunks
 * together: push the bytes of each chunk in order, get the text so far.
 */
export function createUtf8Stream(): { push: (bytes: Uint8Array) => string; flush: () => string } {
  const dec = new TextDecoder("utf-8");
  return {
    push: (bytes) => dec.decode(bytes, { stream: true }),
    flush: () => dec.decode(),
  };
}

/** Concatenates byte arrays. */
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
