// Writes core/testdata/flipbook-ink-ts.json: the vectors of flipbook-ink.json
// encoded the way src/flipbook/ink/codec.ts encodes them (INK1 header +
// CompressionStream("deflate")). modules/flipbook's TestDecodesTSEncodedInk
// decodes them with Go's compress/zlib (Phase 22 spike b, the other direction).
//
//   node scripts/flipbook-ts-ink.mjs        (from frontend/)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../../core/testdata/", import.meta.url));
const vectors = JSON.parse(readFileSync(dir + "flipbook-ink.json", "utf8"));

async function deflate(bytes) {
  const cs = new CompressionStream("deflate");
  const w = cs.writable.getWriter();
  w.write(bytes);
  w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

const out = { comment: "Encoded by frontend/scripts/flipbook-ts-ink.mjs with CompressionStream(deflate). Go must decode each to the same indexes.", valid: [] };
for (const v of vectors.valid) {
  const body = await deflate(Uint8Array.from(v.indices));
  const raw = new Uint8Array(9 + body.length);
  raw.set([0x49, 0x4e, 0x4b, 0x31, v.w & 255, v.w >> 8, v.h & 255, v.h >> 8, 0]);
  raw.set(body, 9);
  out.valid.push({ name: v.name, w: v.w, h: v.h, sha256: v.sha256, ink: Buffer.from(raw).toString("base64") });
}
writeFileSync(dir + "flipbook-ink-ts.json", JSON.stringify(out, null, " ") + "\n");
console.log(`wrote ${out.valid.length} vectors`);
