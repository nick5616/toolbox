/**
 * Files to 16-bit PCM. The Web Audio decoder reads the whole file (media URLs
 * answer 4 MiB at a time, so `fetchAll` joins ranges, as the Video Editor's
 * audio does) and resamples to the context's rate. Live and offline both decode
 * this way, at the plan's rate, so they read identical samples.
 */
import { fetchAll } from "@/viz/analysis";
import type { PcmBuffer, SoundPlan } from "./types";

export type UrlFor = (path: string) => Promise<string>;

export interface Decoder {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
}

export function toInt16(data: Float32Array): Int16Array {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const v = Math.round(data[i]! * 32768);
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  }
  return out;
}

export async function decodeFile(path: string, urlFor: UrlFor, ctx: Decoder): Promise<PcmBuffer> {
  const name = path.split(/[\\/]/).pop() ?? path;
  let audio: AudioBuffer;
  try {
    const bytes = await fetchAll(await urlFor(path));
    audio = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch (e) {
    throw new Error(`Couldn't read the sound in ${name}`, { cause: e });
  }
  const channels = [toInt16(audio.getChannelData(0))];
  if (audio.numberOfChannels > 1) channels.push(toInt16(audio.getChannelData(1)));
  return { id: path, sampleRate: audio.sampleRate, frames: audio.length, channels };
}

export const pcmBytes = (b: PcmBuffer): number => b.frames * b.channels.length * 2;

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
}

/** The distinct files a plan reads. */
export function planPaths(plan: SoundPlan): string[] {
  return [...new Set(plan.buffers.map((b) => b.path))];
}
