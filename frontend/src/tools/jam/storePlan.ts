/**
 * The board as a sound plan: channels with their loops, the standard strip as
 * inserts, and whatever isn't at rest as events at time zero. Also the control
 * table a session is saved with.
 */
import { deckNumber, FITTED } from "@/blocks/live-audio/auto";
import { device } from "@/blocks/dsp/registry";
import type { SoundClip, SoundInsert, SoundLane, SoundPlan, SoundEvent, SoundChord } from "@/blocks/live-audio/types";
import { controls, controlsOn, engineControl, placeOf, type ControlDef } from "./controls";

export const SAMPLE_RATE = 48000;
/** How long a loop keeps going: longer than anyone plays. */
export const TIMELINE_SEC = 3600;
export const SIDES = ["a", "b"] as const;

export interface BoardChannel {
  id: string;
  name: string;
  path: string;
  side: string;
  gainDb: number;
  /** From listening; 0 bpm = unknown. */
  bpm: number;
  firstMs: number;
  durationMs: number;
  /** "drums", "bass", … (who rolls on Tension). */
  role?: string;
}

/** A copy of a channel's sound at the session's tempo; `tag` says how it is tuned. */
export interface Copy {
  tag: string;
  file: string;
  firstMs: number;
}

export interface Board {
  channels: BoardChannel[];
  tempoBpm: number;
  /** "<target>/<control id>" → real value; missing = at rest. */
  values: Record<string, number>;
  chords: SoundChord[];
  seed: number;
  /** The streams standing besides "a" and "b". */
  streams?: string[];
  /** Each stream's and channel's own effects, as the plan is to start with them. */
  chains?: Record<string, PlanFx[]>;
  /** Each channel's copies made so far, at this tempo and some tuning: the first is "fit" 1. */
  fits?: ReadonlyMap<string, readonly Copy[]>;
}

export interface PlanFx {
  id: string;
  device: string;
  off: boolean;
  params: Record<string, number>;
}

export const keyOf = (target: string, id: string): string => `${target}/${id}`;

/** A channel's own level is where its fader rests. */
export function restOf(board: Board, target: string, def: ControlDef): number {
  if (def.id === "gain") return board.channels.find((c) => c.id === target)?.gainDb ?? def.neutral;
  return def.neutral;
}

export const valueOf = (board: Board, target: string, def: ControlDef): number => board.values[keyOf(target, def.id)] ?? restOf(board, target, def);

export const streamsOf = (board: Board): string[] => [...new Set([...SIDES, ...(board.streams ?? []), ...board.channels.map((c) => c.side)])];

export const targetsOf = (board: Board): string[] => [...board.channels.map((c) => c.id), ...streamsOf(board), "master"];

/** Speed that brings a channel to the session's tempo (varispeed until warping is in). */
export function rateOf(channel: Pick<BoardChannel, "bpm">, tempoBpm: number): number {
  if (!(channel.bpm > 0) || !(tempoBpm > 0)) return 1;
  // The same half and double time as the warp jobs (core/arrange/warp Factor).
  let r = tempoBpm / channel.bpm;
  while (r > Math.SQRT2 + 1e-9) r /= 2;
  while (r < Math.SQRT1_2 - 1e-9) r *= 2;
  return Math.abs(r - 1) < 0.001 ? 1 : r;
}

/** The loop a channel plays: whole bars from its first downbeat. */
export function clipOf(channel: BoardChannel, tempoBpm: number): SoundClip {
  const dur = channel.durationMs / 1000;
  const inSec = channel.bpm > 0 && channel.firstMs / 1000 < dur ? channel.firstMs / 1000 : 0;
  let loopSec = Math.max(0, dur - inSec);
  if (channel.bpm > 0) {
    const bar = 240 / channel.bpm;
    const bars = Math.floor(loopSec / bar + 0.03);
    if (bars >= 1) loopSec = Math.min(loopSec, bars * bar);
  }
  return { id: `${channel.id}-clip`, buffer: channel.id, atSec: 0, sec: TIMELINE_SEC, inSec, loopSec, rate: rateOf(channel, tempoBpm), reverse: false, env: [], fadeIn: 0, fadeOut: 0 };
}

/** The devices standing on a lane, in the order the sound goes through them. */
function insertsFor(board: Board, target: string): SoundInsert[] {
  const place = placeOf(target);
  const out = new Map<string, { insert: SoundInsert; order: number }>();
  for (const def of controls()) {
    const spec = def.insert;
    if (!spec || !spec.param || spec.param.startsWith("!") || out.has(spec.id)) continue;
    // A fanned device is turned from "master" but stands on every channel.
    if (spec.fan ? place !== "channel" : !def.on.includes(place)) continue;
    const insert: SoundInsert = { id: `${target}/${spec.id}`, device: spec.device, off: !!spec.off, params: { ...spec.params }, curves: {}, aux: [], fromSec: 0, toSec: 0, seed: 0 };
    if (spec.fan) insert.params.side = board.channels.find((c) => c.id === target)?.side === "b" ? 1 : 0;
    // a fanned device that singles channels out (the Deep End's) is told which one it stands on
    if (spec.fan) insert.params.lane = board.channels.findIndex((c) => c.id === target);
    if (spec.aux === "channels") insert.aux = board.channels.map((c) => c.id);
    if (spec.aux === "drums") insert.aux = board.channels.filter((c) => c.role === "drums").map((c) => c.id);
    out.set(spec.id, { insert, order: spec.order ?? 100 });
  }
  return [...out.values()].sort((a, b) => a.order - b.order).map((x) => x.insert);
}

function fxInserts(board: Board, target: string): SoundInsert[] {
  return (board.chains?.[target] ?? []).map((f) => ({ id: `${target}/fx:${f.id}`, device: f.device, off: f.off, params: { ...f.params }, curves: {}, aux: [], fromSec: 0, toSec: 0, seed: 0 }));
}

/** Everything away from rest, as events at the start. */
export function openingEvents(board: Board): SoundEvent[] {
  const events: SoundEvent[] = [];
  for (const target of targetsOf(board)) {
    for (const def of controlsOn(placeOf(target))) {
      if (def.kind === "jump" || def.id === "play") continue;
      const v = board.values[keyOf(target, def.id)];
      // A channel's level is already in its lane.
      if (v === undefined || Math.abs(v - restOf(board, target, def)) < 1e-9) continue;
      const e = engineControl(def, target);
      events.push({ sec: 0, target: e.target, control: e.control, value: v, glide: 0.01 });
    }
  }
  return events;
}

export function planOf(board: Board): SoundPlan {
  const copiesOf = (c: BoardChannel) => (c.durationMs > 0 ? (board.fits?.get(c.id) ?? []) : []).map((x, i) => ({ ...x, id: `${FITTED}${i ? i + 1 : ""}` }));
  const clipsOf = (c: BoardChannel): SoundClip[] => {
    if (!(c.durationMs > 0)) return [];
    const plain = clipOf(c, board.tempoBpm);
    // The same loop, in the same place in time, read from the copies made at this tempo.
    return [plain, ...copiesOf(c).map((x) => ({ ...plain, id: `${plain.id}${x.id}`, buffer: `${c.id}${x.id}`, inSec: x.firstMs / 1000, loopSec: plain.loopSec / plain.rate, rate: 1 }))];
  };
  const lanes: SoundLane[] = board.channels.map((c) => ({
    id: c.id,
    name: c.name,
    side: c.side,
    gainDb: c.gainDb,
    pan: 0,
    clips: clipsOf(c),
    inserts: [...insertsFor(board, c.id), ...fxInserts(board, c.id)],
    duck: [],
  }));
  return {
    version: 1,
    sampleRate: SAMPLE_RATE,
    seconds: TIMELINE_SEC,
    tempoBpm: board.tempoBpm,
    // A file that couldn't be read has no length: asking the mixer for it would silence the whole stage.
    buffers: [...board.channels.filter((c) => c.durationMs > 0).map((c) => ({ id: c.id, path: c.path })), ...board.channels.flatMap((c) => copiesOf(c).map((x) => ({ id: `${c.id}${x.id}`, path: x.file })))],
    sides: streamsOf(board).filter((id) => board.chains?.[id]?.length).map((id) => ({ id, inserts: fxInserts(board, id) })),
    lanes,
    master: insertsFor(board, "master"),
    events: openingEvents(board),
    seed: board.seed || 1,
    stems: false,
    mix: true,
    dry: false,
    chords: board.chords,
  };
}

/** The controls of the chains' devices: "fx:<id>.off" and "fx:<id>.<param>". */
function fxControls(board: Board) {
  return Object.entries(board.chains ?? {}).flatMap(([target, list]) =>
    list.flatMap((f) => {
      const one = (name: string, min: number, max: number, initial: number, kind: string) => ({ target, id: `fx:${f.id}.${name}`, engineTarget: target, engine: `${target}/fx:${f.id}.${name}`, min, max, neutral: initial, initial, kind, hidden: true });
      return [one("off", 0, 1, f.off ? 1 : 0, "step"), ...(device(f.device)?.params ?? []).map((p) => one(p.id, p.min, p.max, f.params[p.id] ?? p.def, p.scale === "int" || p.scale === "toggle" || p.scale === "choice" ? "step" : "knob"))];
    }),
  );
}

/** How the session's controls map onto the mixer (modules/jam Control). */
export function controlTable(board: Board) {
  const own = targetsOf(board).flatMap((target) =>
    controlsOn(placeOf(target)).map((def) => {
      const e = engineControl(def, target);
      return {
        target,
        id: def.id,
        engineTarget: e.target,
        engine: e.control,
        min: def.min,
        max: def.max,
        neutral: restOf(board, target, def),
        // Playing starts stopped; a device that waits to be switched in starts off.
        initial: def.id === "play" ? 0 : def.id === "to" ? deckNumber(board.channels.find((c) => c.id === target)?.side ?? "a") : valueOf(board, target, def),
        kind: def.kind as string,
        hidden: !!def.hidden,
      };
    }),
  );
  return [...own, ...fxControls(board)];
}
