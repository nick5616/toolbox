/** The small sounds: a part's best second under the pointer, and the wooden knock when something settles. */
import { speakers } from "@/lib/volume";
import { MediaService } from "@/lib/api";
import { useHorizon } from "./store";

const VOLUME = 0.35;
let audio: HTMLAudioElement | null = null;
let timer = 0;
let wanted = "";
let ctx: AudioContext | null = null;

export function stopPreview(): void {
  wanted = "";
  window.clearTimeout(timer);
  audio?.pause();
}

/** Plays one second of a file from `fromMs`, quietly. Nothing while the song is playing or sound is off. */
export async function preview(path: string, fromMs: number): Promise<void> {
  const s = useHorizon.getState();
  if (s.soundOff || s.playing) return;
  stopPreview();
  wanted = path;
  try {
    const url = await MediaService.URLFor(path);
    if (wanted !== path) return;
    audio ??= new Audio();
    audio.src = url;
    audio.volume = VOLUME;
    audio.currentTime = Math.max(0, fromMs / 1000);
    await audio.play();
    timer = window.setTimeout(stopPreview, 1100);
  } catch {
    // a preview that can't play is just silence
  }
}

/** A short knock: something with weight has been put down. */
export function knock(weight = 0.5): void {
  if (useHorizon.getState().soundOff || typeof AudioContext === "undefined") return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(260 - 140 * weight, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.09);
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    osc.connect(gain).connect(speakers(ctx));
    osc.start(t);
    osc.stop(t + 0.15);
  } catch {
    // no sound device: the eye still sees it settle
  }
}

export function disposePreview(): void {
  stopPreview();
  audio = null;
  void ctx?.close().catch(() => {});
  ctx = null;
}
