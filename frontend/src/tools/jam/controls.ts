/**
 * The control registry: every control on Jam's board, with where it lives in
 * the mixer, its range, its neutral value and how to say it in a sentence.
 * The board, the plan, the raw log, the performance map, MIDI export and (later)
 * MIDI Learn all read this and nothing else.
 *
 * To add a control (Bend, the Deep End, a Cabinet effect), call
 * `registerControl` once, at import time:
 *
 *   registerControl({
 *     id: "geode.crack", label: "crystal crack", on: ["channel", "master"],
 *     kind: "knob", family: "space", min: 0, max: 1, neutral: 0, unit: "%",
 *     insert: { id: "geode", device: "geode", param: "crack", params: {}, off: true },
 *   });
 *
 * An insert that starts `off` is switched in the first time the control leaves
 * its neutral, and that switch is logged like any other change.
 */
import type { Family, MoveKind } from "@/blocks/performance/types";
import { device } from "@/blocks/dsp/registry";

export type Place = "channel" | "side" | "master";
export type Unit = "%" | "dB" | "x" | "s" | "onoff" | "lr";

export interface InsertSpec {
  /** The insert's name on its lane: the mixer's id is "<target>/<id>". */
  id: string;
  device: string;
  /** The device parameter this control turns ("" = the insert's on/off switch). */
  param: string;
  /** Fixed settings of the device. */
  params: Record<string, number>;
  off?: boolean;
}

export interface ControlDef {
  id: string;
  label: string;
  on: readonly Place[];
  kind: MoveKind;
  family: Family;
  min: number;
  max: number;
  neutral: number;
  unit: Unit;
  insert?: InsertSpec;
  /** The mixer's own control name, when it isn't an insert parameter (default: id). */
  engine?: string;
  /** Follows Snap when played (jumps, loops, mutes). */
  snaps?: boolean;
  /** Logged and replayed, but not drawn. */
  hidden?: boolean;
  /** One honest line about what it does to the audio. */
  tip: string;
}

const registry = new Map<string, ControlDef>();

export function registerControl(def: ControlDef): void {
  registry.set(def.id, def);
  // A device that starts switched off needs its switch in the log too.
  if (def.insert?.off && def.insert.param) {
    const id = `${def.insert.id}.off`;
    const had = registry.get(id);
    registry.set(id, {
      id,
      label: `${def.label} switch`,
      on: had ? [...new Set([...had.on, ...def.on])] : def.on,
      kind: "step",
      family: def.family,
      min: 0,
      max: 1,
      neutral: 1,
      unit: "onoff",
      insert: { ...def.insert, param: "" },
      hidden: true,
      tip: "",
    });
  }
}

export const control = (id: string): ControlDef | undefined => registry.get(id);
export const controls = (): ControlDef[] => [...registry.values()];
export const controlsOn = (place: Place): ControlDef[] => controls().filter((c) => c.on.includes(place));

export const placeOf = (target: string): Place => (target === "master" ? "master" : target === "a" || target === "b" ? "side" : "channel");

/** What the mixer is told: (target, control). */
export function engineControl(def: ControlDef, target: string): { target: string; control: string } {
  if (!def.insert) return { target, control: def.engine ?? def.id };
  const name = def.insert.param || "off";
  return { target, control: `${target}/${def.insert.id}.${name}` };
}

export const toNorm = (d: ControlDef, v: number): number => Math.max(0, Math.min(1, (v - d.min) / (d.max - d.min)));
export const toReal = (d: ControlDef, n: number): number => d.min + Math.max(0, Math.min(1, n)) * (d.max - d.min);

/** A real value written for a person. Knobs read as their travel: a filter at rest is 50%. */
export function format(d: ControlDef, v: number): string {
  switch (d.unit) {
    case "dB":
      if (v <= d.min + 0.05) return "silent";
      return `${v > 0.05 ? "+" : ""}${Math.abs(v) < 0.05 ? "0" : v.toFixed(1)} dB`;
    case "x":
      return `${v.toFixed(2)}×`;
    case "s":
      return `${v.toFixed(2)} s`;
    case "onoff":
      return v >= 0.5 ? "on" : "off";
    default:
      return `${Math.round(toNorm(d, v) * 100)}%`;
  }
}

// ---------- the standard strip ----------

export const FADER_MIN = -60;
export const FADER_MAX = 6;

const eqRange = device("eq3")?.params.find((p) => p.id === "low");
const EQ_MIN = eqRange?.min ?? -36;
const EQ_MAX = eqRange?.max ?? 9;

const base = { on: ["channel"] as readonly Place[], kind: "knob" as const, unit: "%" as const };

registerControl({ ...base, id: "gain", label: "volume", on: ["channel", "side", "master"], family: "level", min: FADER_MIN, max: FADER_MAX, neutral: 0, unit: "dB", tip: "How loud it is in the mix." });
registerControl({ ...base, id: "mute", label: "mute", on: ["channel", "side"], kind: "switch", family: "level", min: 0, max: 1, neutral: 0, unit: "onoff", snaps: true, tip: "Silences it." });
registerControl({ ...base, id: "solo", label: "solo", on: ["channel", "side"], kind: "switch", family: "level", min: 0, max: 1, neutral: 0, unit: "onoff", snaps: true, tip: "Silences everything else." });
registerControl({ ...base, id: "pan", label: "pan", family: "mix", min: -1, max: 1, neutral: 0, tip: "Left to right." });
for (const [band, label, tip] of [
  ["low", "low", "Below 250 Hz. All the way down removes it."],
  ["mid", "mid", "250 Hz to 3 kHz."],
  ["high", "high", "Above 3 kHz."],
] as const) {
  registerControl({ ...base, id: `eq.${band}`, label, family: "tone", min: EQ_MIN, max: EQ_MAX, neutral: 0, unit: "dB", insert: { id: "eq", device: "eq3", param: band, params: {} }, tip });
}
registerControl({ ...base, id: "filter", label: "filter", on: ["channel", "master"], family: "filter", min: -1, max: 1, neutral: 0, insert: { id: "filter", device: "filter", param: "amount", params: {} }, tip: "Left removes the highs, right removes the lows." });
registerControl({
  ...base,
  id: "echo",
  label: "echo out",
  family: "space",
  min: 0,
  max: 1,
  neutral: 0,
  insert: { id: "echo", device: "echo", param: "send", params: { time: 5, feedback: 0.55, mix: 0.75, tone: -0.25, send: 0 }, off: true },
  tip: "Throws the sound into an echo that rings on after it.",
});
registerControl({ ...base, id: "xfade", label: "crossfader", on: ["master"], family: "mix", min: -1, max: 1, neutral: 0, tip: "Side A to side B." });
registerControl({ ...base, id: "tempo", label: "tempo", on: ["master"], family: "time", min: 0.5, max: 1.5, neutral: 1, unit: "x", tip: "Speed and pitch together, like vinyl." });
registerControl({ ...base, id: "jump", label: "jump", on: ["side", "master"], kind: "jump", family: "time", min: 0, max: 3600, neutral: 0, unit: "s", snaps: true, tip: "Moves the playhead." });
registerControl({ ...base, id: "loop", label: "loop", on: ["side", "master"], kind: "switch", family: "time", min: 0, max: 64, neutral: 0, unit: "s", snaps: true, tip: "Goes round the same stretch." });
registerControl({ ...base, id: "play", label: "play", on: ["master"], kind: "step", family: "time", min: 0, max: 1, neutral: 1, unit: "onoff", tip: "Stop and go." });
