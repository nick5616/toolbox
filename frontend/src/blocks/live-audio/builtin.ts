/** Decodes a tool's computed sound (a blob URL) for the store. */
import { decodeFile, type Decoder, type UrlFor } from "./decode";

export async function decodeBuiltin(path: string, urlFor: UrlFor): Promise<{ data: Int16Array; nch: number }> {
  const ctx: Decoder = new OfflineAudioContext(2, 1, 48000);
  const b = await decodeFile(path, urlFor, ctx);
  const nch = b.channels.length;
  const data = new Int16Array(b.frames * nch);
  b.channels.forEach((c, n) => {
    for (let i = 0; i < b.frames; i++) data[i * nch + n] = c[i]!;
  });
  return { data, nch };
}
