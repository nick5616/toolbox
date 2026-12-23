/**
 * The auditioner: plays one file, or one stretch of it, outside the press
 * engine, so anything on the sheet can be heard where it is listed. One thing
 * at a time, and it stops when anything else plays (`hush`).
 */
import { create } from "zustand";
import { MediaService } from "@/lib/api";
import { toast } from "@/components";

export interface Hearing {
  /** What is being auditioned ("" = nothing). */
  key: string;
  loading: boolean;
}

export const useHearing = create<Hearing>(() => ({ key: "", loading: false }));

let ctx: AudioContext | null = null;
/** The element that is sounding. A media element streams, so a whole song starts at once. */
let player: HTMLAudioElement | null = null;
let timer = 0;
let asked = 0;
const others = new Set<() => void>();

/** Called when an audition starts, so whatever else is sounding can stop. */
export function onHear(stop: () => void): () => void {
  others.add(stop);
  return () => others.delete(stop);
}

/** Where the audition is in the file, seconds (null when nothing sounds). */
export function heardAt(): number | null {
  return player && !player.paused ? player.currentTime : null;
}

export function hush(): void {
  asked++;
  window.clearInterval(timer);
  if (player) {
    player.onended = null;
    player.pause();
    player.removeAttribute("src");
    player.load();
    player = null;
  }
  if (useHearing.getState().key) useHearing.setState({ key: "", loading: false });
}

/**
 * Plays `sec` seconds of a file from `from` (to its end when not said).
 * Asking again with the same key stops it.
 */
export async function hear(key: string, path: string, from = 0, sec = 0): Promise<void> {
  if (useHearing.getState().key === key) return hush();
  hush();
  const mine = asked;
  for (const stop of others) stop();
  useHearing.setState({ key, loading: true });
  try {
    const url = await MediaService.URLFor(path);
    if (mine !== asked) return;
    ctx ??= new AudioContext({ latencyHint: "interactive" });
    if (ctx.state === "suspended") void ctx.resume();
    const a = new Audio();
    a.crossOrigin = "anonymous";
    a.preload = "auto";
    a.src = url;
    ctx.createMediaElementSource(a).connect(ctx.destination);
    player = a;
    a.onended = () => mine === asked && hush();
    if (from > 0) a.currentTime = from;
    await a.play();
    if (mine !== asked) return;
    useHearing.setState({ loading: false });
    if (sec > 0)
      timer = window.setInterval(() => {
        if (a.currentTime >= from + sec) hush();
      }, 30);
  } catch {
    if (mine !== asked) return;
    hush();
    toast({ title: "Couldn't play that file", tone: "danger" });
  }
}
