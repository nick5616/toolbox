/**
 * The auditioner: plays one file, or one stretch of it, outside the press
 * engine, so anything on the sheet can be heard where it is listed. One thing
 * at a time, and it stops when anything else plays (`hush`).
 */
import { create } from "zustand";
import { MediaService } from "@/lib/api";
import { toast } from "@/components";
import { fetchAll } from "@/viz/analysis";

export interface Hearing {
  /** What is being auditioned ("" = nothing). */
  key: string;
  loading: boolean;
}

export const useHearing = create<Hearing>(() => ({ key: "", loading: false }));

/** Decoded files kept for the next press of the same button. */
const KEPT = 3;
const RATE = 44100;

let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
let startedAt = 0;
let fromSec = 0;
let asked = 0;
const kept = new Map<string, Promise<AudioBuffer>>();
const others = new Set<() => void>();

/** Called when an audition starts, so whatever else is sounding can stop. */
export function onHear(stop: () => void): () => void {
  others.add(stop);
  return () => others.delete(stop);
}

/** Where the audition is in the file, seconds (null when nothing sounds). */
export function heardAt(): number | null {
  return source && ctx ? fromSec + (ctx.currentTime - startedAt) : null;
}

function read(path: string): Promise<AudioBuffer> {
  let p = kept.get(path);
  if (p) kept.delete(path);
  else
    p = (async () => {
      const bytes = await fetchAll(await MediaService.URLFor(path));
      return ctx!.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    })();
  kept.set(path, p);
  p.catch(() => kept.delete(path));
  for (const old of kept.keys()) if (kept.size > KEPT) kept.delete(old);
  return p;
}

export function hush(): void {
  asked++;
  if (source) {
    source.onended = null;
    source.stop();
    source.disconnect();
    source = null;
  }
  if (useHearing.getState().key) useHearing.setState({ key: "", loading: false });
}

/**
 * Plays `sec` seconds of a file from `from` (the whole file when not said).
 * Asking again with the same key stops it.
 */
export async function hear(key: string, path: string, from = 0, sec = 0): Promise<void> {
  if (useHearing.getState().key === key) return hush();
  hush();
  const mine = asked;
  for (const stop of others) stop();
  ctx ??= new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  if (ctx.state === "suspended") void ctx.resume();
  useHearing.setState({ key, loading: true });
  try {
    const audio = await read(path);
    if (mine !== asked) return;
    const s = ctx.createBufferSource();
    const gain = ctx.createGain();
    s.buffer = audio;
    s.connect(gain);
    gain.connect(ctx.destination);
    const at = Math.max(0, Math.min(audio.duration - 0.05, from));
    const length = Math.min(audio.duration - at, sec > 0 ? sec : audio.duration);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.01);
    gain.gain.setValueAtTime(1, ctx.currentTime + Math.max(0.01, length - 0.02));
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + length);
    s.onended = () => {
      if (source === s) {
        source = null;
        useHearing.setState({ key: "", loading: false });
      }
    };
    s.start(0, at, length);
    source = s;
    startedAt = ctx.currentTime;
    fromSec = at;
    useHearing.setState({ loading: false });
  } catch {
    if (mine !== asked) return;
    useHearing.setState({ key: "", loading: false });
    toast({ title: "Couldn't play that file", tone: "danger" });
  }
}
