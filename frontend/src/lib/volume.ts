/**
 * How loud Toolbox is, 0 to 200 %. Whatever makes sound sends it to
 * `speakers(ctx)` instead of the context's destination; plain media elements
 * are caught as they start to play (`followMedia`). Above 100 % a limiter keeps
 * the extra from clipping. Exports and recordings never pass through here.
 */
import { create } from "zustand";

const KEY = "toolbox.volume";
export const MAX_VOLUME = 2;

interface Volume {
  /** 1 = as it was made. */
  level: number;
  muted: boolean;
}

const read = (): Volume => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Volume> | null;
    const level = Number(v?.level ?? 1);
    return { level: Number.isFinite(level) ? Math.min(MAX_VOLUME, Math.max(0, level)) : 1, muted: v?.muted === true };
  } catch {
    return { level: 1, muted: false };
  }
};

export const useVolume = create<Volume>(read);

export function setVolume(level: number, muted = false): void {
  useVolume.setState({ level: Math.min(MAX_VOLUME, Math.max(0, level)), muted });
  try {
    localStorage.setItem(KEY, JSON.stringify(useVolume.getState()));
  } catch {
    // not remembered, still heard
  }
}
export const toggleMute = (): void => setVolume(useVolume.getState().level, !useVolume.getState().muted);

/** The gain for a slider position: what the ear calls half is well under half. */
export const gainOf = (v: Volume): number => (v.muted ? 0 : v.level <= 1 ? v.level ** 2 : v.level);

/** The little of a context this needs (tools type theirs narrowly). */
export type SpeakerContext = Pick<BaseAudioContext, "currentTime" | "createGain"> & { readonly destination: AudioNode; readonly state?: string; createDynamicsCompressor?(): DynamicsCompressorNode };

interface Out {
  gain: GainNode;
  limiter: DynamicsCompressorNode | null;
}
const outs = new Map<SpeakerContext, Out>();

function apply(ctx: SpeakerContext, out: Out, now = false): void {
  const g = gainOf(useVolume.getState());
  if (g > 1 && !out.limiter && ctx.createDynamicsCompressor) {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = -2;
    c.knee.value = 0;
    c.ratio.value = 20;
    c.attack.value = 0.001;
    c.release.value = 0.08;
    // the compressor makes up for its threshold by itself: take that back
    const trim = ctx.createGain();
    trim.gain.value = 0.86;
    out.gain.disconnect();
    out.gain.connect(c).connect(trim).connect(ctx.destination);
    out.limiter = c;
  } else if (g <= 1 && out.limiter) {
    out.gain.disconnect();
    out.gain.connect(ctx.destination);
    out.limiter = null;
  }
  if (now || !out.gain.gain.setTargetAtTime) out.gain.gain.value = g;
  else out.gain.gain.setTargetAtTime(g, ctx.currentTime, 0.015);
}

/** Where a context's sound goes. */
export function speakers(ctx: SpeakerContext): AudioNode {
  let out = outs.get(ctx);
  if (!out) {
    for (const old of outs.keys()) if (old.state === "closed") outs.delete(old);
    out = { gain: ctx.createGain(), limiter: null };
    out.gain.connect(ctx.destination);
    outs.set(ctx, out);
    apply(ctx, out, true);
  }
  return out.gain;
}

// ---------- plain <audio> and <video> ----------

const routed = new WeakSet<HTMLMediaElement>();
const sounding = new Set<HTMLMediaElement>();
let house: AudioContext | null = null;

/** Only our own files: a foreign one would fall silent in a graph. */
const ours = (el: HTMLMediaElement): boolean => {
  const src = el.currentSrc || el.src;
  return src.startsWith("blob:") || src.startsWith("data:") || (!!src && new URL(src, location.href).origin === location.origin);
};

function route(el: HTMLMediaElement): void {
  if (routed.has(el) || gainOf(useVolume.getState()) === 1 || !ours(el)) return;
  routed.add(el);
  try {
    house ??= new AudioContext();
    if (house.state === "suspended") void house.resume();
    house.createMediaElementSource(el).connect(speakers(house));
  } catch {
    // already in somebody's graph, which ends at `speakers` too
  }
}

/** Puts media elements under the slider. Call once, before anything plays. */
export function followMedia(): void {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    sounding.add(this);
    this.addEventListener("pause", () => sounding.delete(this), { once: true });
    route(this);
    if (house?.state === "suspended" && routed.has(this)) void house.resume();
    return play.call(this);
  };
  document.addEventListener("play", (e) => e.target instanceof HTMLMediaElement && (sounding.add(e.target), route(e.target)), true);
}

useVolume.subscribe(() => {
  for (const [ctx, out] of outs) apply(ctx, out);
  for (const el of sounding) route(el);
});
if (typeof window !== "undefined") window.addEventListener("storage", (e) => e.key === KEY && useVolume.setState(read()));
