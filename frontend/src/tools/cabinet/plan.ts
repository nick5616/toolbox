/** The SoundPlan for what Cabinet is playing: one lane, the sources on it, the rack as its inserts. */
import { SOUND_PLAN_VERSION, type SoundChord, type SoundClip, type SoundInsert, type SoundPlan } from "@/blocks/live-audio/types";
import { PAD_NOTES, PAD_SEC, padPath } from "./loops";

/** How long the timeline runs before it goes back to the start. */
export const TIMELINE_SEC = 1800;
export const LANE = "src";

export interface Slot {
  id: string;
  effect: string;
  preset: string;
  params: Record<string, number>;
  seed: number;
  off: boolean;
}

export interface FileSource {
  path: string;
  name: string;
  seconds: number;
  /** 0 until the analysis has answered. */
  bpm: number;
  /** Seconds to the first downbeat. */
  downbeat: number;
  key: string;
  chords: SoundChord[];
}

export interface Source {
  /** Your file; null = only the note pads. */
  file: FileSource | null;
  /** The stretch that repeats, in the file's seconds (null = all of it). */
  loop: [number, number] | null;
  /** Files you have put in before, newest first. */
  recent: string[];
}

/** The part of the file that plays, and repeats: [from, to). */
export function stretch(source: Source): [number, number] {
  const length = source.file?.seconds ?? 0;
  const [a, b] = source.loop ?? [0, length];
  const from = Math.max(0, Math.min(a, length));
  return [from, Math.max(from, Math.min(b, length))];
}

/** Where in the file the timeline is, `sec` after play started at the stretch's beginning. */
export function filePos(source: Source, sec: number): number {
  const [from, to] = stretch(source);
  return to > from ? from + (Math.max(0, sec) % (to - from)) : from;
}

/** A struck note pad, placed on the timeline. */
export interface Hit {
  note: number;
  at: number;
}

const clip = (id: string, buffer: string, atSec: number, sec: number, loopSec = 0): SoundClip => ({ id, buffer, atSec, sec, inSec: 0, loopSec, rate: 1, reverse: false, env: [], fadeIn: 0, fadeOut: 0 });

export const inserts = (slots: readonly Slot[]): SoundInsert[] =>
  slots.map((s) => ({ id: s.id, device: s.effect, off: s.off, params: { ...s.params }, curves: {}, aux: [], fromSec: 0, toSec: 0, seed: s.seed }));

export function tempoOfSource(source: Source): number {
  return source.file?.bpm || 120;
}

/** The plan; `silent` leaves the file off the lane (stopped: the pads still sound). */
export function buildPlan(source: Source, slots: readonly Slot[], hits: readonly Hit[], silent = false): SoundPlan {
  const clips: SoundClip[] = [];
  const buffers = new Set<string>(PAD_NOTES.map(padPath));
  const chords: SoundChord[] = [];
  const f = source.file;
  const [from, to] = stretch(source);
  const len = to - from;
  if (f && !silent && len > 0) {
    buffers.add(f.path);
    clips.push({ ...clip("file", f.path, 0, TIMELINE_SEC, len), inSec: from });
    // the chord already sounding where the stretch begins, then each change inside it
    const held = [...f.chords].reverse().find((c) => c.sec <= from);
    for (let at = 0; at < TIMELINE_SEC && f.chords.length; at += Math.max(1, len)) {
      if (held) chords.push({ sec: at, notes: held.notes });
      for (const c of f.chords) if (c.sec > from && c.sec < to) chords.push({ sec: at + c.sec - from, notes: c.notes });
    }
  }
  hits.forEach((h, i) => clips.push(clip(`pad${i}:${h.at.toFixed(3)}`, padPath(h.note), h.at, PAD_SEC)));
  return {
    version: SOUND_PLAN_VERSION,
    sampleRate: 48000,
    seconds: TIMELINE_SEC,
    tempoBpm: tempoOfSource(source),
    buffers: [...buffers].map((b) => ({ id: b, path: b })),
    lanes: [{ id: LANE, name: "Cabinet", side: "", gainDb: 0, pan: 0, clips, inserts: inserts(slots), duck: [] }],
    master: [],
    events: [],
    seed: 1,
    stems: false,
    mix: true,
    dry: false,
    chords,
  };
}
