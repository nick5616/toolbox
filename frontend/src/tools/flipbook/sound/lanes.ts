/**
 * Pure logic of the Sound drawer (Phase 22 SPEC §1.6): where cues sit, how far
 * they play, and the document edits for placing, moving, removing and muting.
 * Lanes are monophonic like a drum pad: one cue per lane per frame, and a cue
 * plays to its end or until the next cue on its lane.
 */
import { frameStartsMs, totalMs } from "@/flipbook/timing";
import { SOUND_LANES, type FlipCue, type FlipDoc, type FlipSound } from "@/flipbook/types";
import { parseView, withView } from "./docAccess";

export const MAX_CUES = 2000;
export const MAX_SOUNDS = 32;
export const MIN_GAIN = -24;
export const MAX_GAIN = 12;
export const MAX_SOUND_MS = 60_000;

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A fresh 8-character [a-z0-9] id, as Go's NewID. */
export function newId(): string {
  const out: string[] = [];
  const buf = new Uint8Array(8);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(buf);
  else for (let i = 0; i < 8; i++) buf[i] = Math.floor(Math.random() * 256);
  for (const b of buf) out.push(ALPHABET.charAt(b % ALPHABET.length));
  return out.join("");
}

export const clampGain = (g: number): number => Math.max(MIN_GAIN, Math.min(MAX_GAIN, Math.round(g)));

export function frameIndexOf(doc: FlipDoc, frameId: string): number {
  return doc.frames.findIndex((f) => f.id === frameId);
}

/** The cue sitting on (lane, frame), if any. */
export function cueAt(doc: FlipDoc, lane: number, frameId: string): FlipCue | undefined {
  return doc.cues.find((c) => c.lane === lane && c.frame === frameId);
}

/** Cues of one lane in frame order. */
export function laneCues(doc: FlipDoc, lane: number): FlipCue[] {
  return doc.cues
    .filter((c) => c.lane === lane)
    .map((c) => ({ c, i: frameIndexOf(doc, c.frame) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.c);
}

export interface CueSpan {
  cue: FlipCue;
  /** Frame index the cue starts on. */
  start: number;
  /** Frames the cue sounds for (≥ 1): its length, cut off by the next cue on the lane. */
  span: number;
  /** True when the next cue on the lane cuts it short. */
  cutOff: boolean;
}

/** Where every cue starts and how many frame columns it fills. */
export function cueSpans(doc: FlipDoc): CueSpan[] {
  const holds = doc.frames.map((f) => f.hold);
  const starts = frameStartsMs(holds, doc.fps);
  const total = totalMs(holds, doc.fps);
  const sounds = new Map(doc.sounds.map((s) => [s.id, s]));
  const out: CueSpan[] = [];
  for (let lane = 0; lane < SOUND_LANES; lane++) {
    const cues = laneCues(doc, lane);
    cues.forEach((cue, k) => {
      const start = frameIndexOf(doc, cue.frame);
      const startMs = starts[start] ?? 0;
      const dur = sounds.get(cue.sound)?.durationMs ?? 0;
      let endMs = startMs + dur;
      let cutOff = false;
      const next = cues[k + 1];
      if (next) {
        const nextMs = starts[frameIndexOf(doc, next.frame)] ?? total;
        if (nextMs < endMs) {
          endMs = nextMs;
          cutOff = true;
        }
      }
      let end = start + 1;
      while (end < doc.frames.length && (starts[end] ?? total) < endMs) end++;
      out.push({ cue, start, span: Math.max(1, end - start), cutOff });
    });
  }
  return out;
}

export interface PlaceResult {
  doc: FlipDoc;
  cue: FlipCue;
}

/**
 * Puts a cue of `soundId` on (lane, frame). The lane is monophonic: a cue
 * already at that frame on that lane is replaced. `sound` is a sound to add to
 * the bin in the same step. Returns null when a limit is hit or the target
 * doesn't exist.
 */
export function placeCue(doc: FlipDoc, o: { lane: number; frameId: string; soundId: string; gain?: number; sound?: FlipSound }): PlaceResult | null {
  if (o.lane < 0 || o.lane >= SOUND_LANES) return null;
  if (frameIndexOf(doc, o.frameId) < 0) return null;
  const sounds = o.sound && !doc.sounds.some((s) => s.id === o.sound?.id) ? [...doc.sounds, o.sound] : doc.sounds;
  if (sounds.length > MAX_SOUNDS) return null;
  if (!sounds.some((s) => s.id === o.soundId)) return null;
  const kept = doc.cues.filter((c) => !(c.lane === o.lane && c.frame === o.frameId));
  if (kept.length >= MAX_CUES) return null;
  const cue: FlipCue = { id: newId(), lane: o.lane, frame: o.frameId, sound: o.soundId, gain: clampGain(o.gain ?? 0) };
  return { doc: { ...doc, sounds, cues: [...kept, cue] }, cue };
}

/** Moves a cue to (lane, frame); a cue already there is replaced (monophonic). */
export function moveCue(doc: FlipDoc, cueId: string, lane: number, frameId: string): FlipDoc | null {
  const cue = doc.cues.find((c) => c.id === cueId);
  if (!cue || lane < 0 || lane >= SOUND_LANES || frameIndexOf(doc, frameId) < 0) return null;
  const rest = doc.cues.filter((c) => c.id !== cueId && !(c.lane === lane && c.frame === frameId));
  return { ...doc, cues: [...rest, { ...cue, lane, frame: frameId }] };
}

/** Moves a cue by whole frames along its lane (←/→), clamped to the reel. */
export function nudgeCue(doc: FlipDoc, cueId: string, delta: number): FlipDoc | null {
  const cue = doc.cues.find((c) => c.id === cueId);
  if (!cue) return null;
  const at = frameIndexOf(doc, cue.frame);
  const to = Math.max(0, Math.min(doc.frames.length - 1, at + delta));
  const target = doc.frames[to];
  if (!target || to === at) return null;
  return moveCue(doc, cueId, cue.lane, target.id);
}

export function removeCue(doc: FlipDoc, cueId: string): FlipDoc {
  return { ...doc, cues: doc.cues.filter((c) => c.id !== cueId) };
}

export function setCueGain(doc: FlipDoc, cueId: string, gain: number): FlipDoc {
  return { ...doc, cues: doc.cues.map((c) => (c.id === cueId ? { ...c, gain: clampGain(gain) } : c)) };
}

/** Per-lane mute flags (always 4), stored in the document's view settings. */
export function mutedLanes(doc: FlipDoc): boolean[] {
  const m = parseView(doc).mutedLanes;
  return Array.from({ length: SOUND_LANES }, (_, i) => Array.isArray(m) && m[i] === true);
}

export function setLaneMuted(doc: FlipDoc, lane: number, muted: boolean): FlipDoc {
  const next = mutedLanes(doc);
  next[lane] = muted;
  return withView(doc, { mutedLanes: next });
}

/** The master "Sound on/off" for the preview (the view's `soundOff`). */
export function soundOff(doc: FlipDoc): boolean {
  return parseView(doc).soundOff === true;
}

export function setSoundOff(doc: FlipDoc, off: boolean): FlipDoc {
  return withView(doc, { soundOff: off });
}

/** Removes a sound from the bin, and every cue that used it. */
export function removeSound(doc: FlipDoc, soundId: string): FlipDoc {
  return { ...doc, sounds: doc.sounds.filter((s) => s.id !== soundId), cues: doc.cues.filter((c) => c.sound !== soundId) };
}

/** "m:ss" for a millisecond count. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A sound as the service returns it (its `kind` is a plain string on the wire) typed as the document's. */
export function asSound(s: { id: string; name: string; kind: string; kitId?: string; source?: string; durationMs: number }): FlipSound {
  const kind = s.kind === "kit" || s.kind === "recorded" ? s.kind : "imported";
  return { ...s, kind };
}
