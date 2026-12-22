/** The SoundPlan for what Cabinet is playing: one lane, the sources on it, the rack as its inserts. */
import { SOUND_PLAN_VERSION, type SoundChord, type SoundClip, type SoundInsert, type SoundPlan } from "@/blocks/live-audio/types";
import { LOOP_BPM, LOOP_CHORDS, LOOP_SEC, loopPath, PAD_NOTES, PAD_SEC, padPath, type LoopId } from "./loops";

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
  bpm: number;
  chords: SoundChord[];
}

export interface Source {
  kind: "loops" | "file";
  loops: LoopId[];
  file: FileSource | null;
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
  return source.kind === "file" && source.file ? source.file.bpm : LOOP_BPM;
}

export function buildPlan(source: Source, slots: readonly Slot[], hits: readonly Hit[]): SoundPlan {
  const clips: SoundClip[] = [];
  const buffers = new Set<string>(PAD_NOTES.map(padPath));
  let chords: SoundChord[] = [];
  if (source.kind === "file" && source.file) {
    const f = source.file;
    buffers.add(f.path);
    clips.push(clip("file", f.path, 0, TIMELINE_SEC, f.seconds));
    for (let at = 0; at < TIMELINE_SEC && f.chords.length; at += f.seconds) for (const c of f.chords) chords.push({ sec: at + c.sec, notes: c.notes });
  } else {
    for (const id of source.loops) {
      buffers.add(loopPath(id));
      clips.push(clip(id, loopPath(id), 0, TIMELINE_SEC, LOOP_SEC));
    }
    const bar = LOOP_SEC / LOOP_CHORDS.length;
    chords = Array.from({ length: Math.ceil(TIMELINE_SEC / bar) }, (_, i) => ({ sec: i * bar, notes: LOOP_CHORDS[i % LOOP_CHORDS.length]! }));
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
