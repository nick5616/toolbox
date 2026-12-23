/** Reading a file of your own: where the engine fetches it, and what the window learns from it first. */
import { MediaService } from "@/lib/api";
import { fetchAll } from "@/viz/analysis";
import { chordsOf, envelope, tempoOf, type Envelope } from "./listen";
import { builtinUrl, RATE, type Stereo } from "./loops";
import type { FileSource } from "./plan";

export const AUDIO_EXTS = ["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus", "aif", "aiff", "wma", "mp4", "mov", "mkv", "webm"];

export const isAudioPath = (p: string): boolean => AUDIO_EXTS.includes(p.split(".").pop()?.toLowerCase() ?? "");

/** For LiveEngine.load: built-ins are computed here, files come from the media server. */
export async function urlFor(path: string): Promise<string> {
  return builtinUrl(path) ?? (await MediaService.URLFor(path));
}

async function decode(path: string): Promise<Stereo> {
  // media URLs answer a few MiB at a time: one plain fetch would cut a long file short
  const bytes = await fetchAll(await urlFor(path));
  const ctx = new OfflineAudioContext(2, 1, RATE);
  const audio = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const L = audio.getChannelData(0);
  return { L, R: audio.numberOfChannels > 1 ? audio.getChannelData(1) : L };
}

export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;

/** Decodes the file once to measure it: length, loudness over time, tempo and a chord a bar. */
export async function readFile(path: string): Promise<{ file: FileSource; env: Envelope }> {
  const sound = await decode(path);
  const env = envelope(sound, RATE);
  if (!(env.seconds > 0.05)) throw new Error("no sound");
  const bpm = tempoOf(env);
  return { file: { path, name: baseName(path), seconds: sound.L.length / RATE, bpm, chords: chordsOf(sound, RATE, bpm) }, env };
}
