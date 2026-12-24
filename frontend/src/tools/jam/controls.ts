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
  /** Where it sits in its lane's chain (lower is earlier). */
  order?: number;
  /**
   * One hand on a device that lives on every channel: the control is on
   * "master" and turns every channel's copy.
   */
  fan?: boolean;
  /** Lanes the device also hears: every channel, or the drum channels. */
  aux?: "channels" | "drums";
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
  /** Its own way of saying a value. */
  format?: (v: number) => string;
  /** Part of a morph pad state (the board's sound, never its transport or a momentary hand). */
  morph?: boolean;
}

const registry = new Map<string, ControlDef>();

export function registerControl(def: ControlDef): void {
  registry.set(def.id, { morph: def.kind === "knob" && def.family !== "time" && !def.hidden, ...def });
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
      morph: false,
    });
  }
}

export const control = (id: string): ControlDef | undefined => registry.get(id);
export const controls = (): ControlDef[] => [...registry.values()];
export const controlsOn = (place: Place): ControlDef[] => controls().filter((c) => c.on.includes(place));

/** A stream's id: "a", "b", then "s3", "s4", … (a channel's is "c<n>"). */
export const isStream = (target: string): boolean => /^(a|b|s\d+)$/.test(target);

export const placeOf = (target: string): Place => (target === "master" ? "master" : isStream(target) ? "side" : "channel");

/** What the mixer is told: (target, control). */
export function engineControl(def: ControlDef, target: string): { target: string; control: string } {
  if (!def.insert) return { target, control: def.engine ?? def.id };
  const name = def.insert.param || "off";
  const id = `${def.insert.fan ? "*" : target}/${def.insert.id}`;
  return { target, control: name.startsWith("!") ? `${id}${name}` : `${id}.${name}` };
}

export const toNorm = (d: ControlDef, v: number): number => Math.max(0, Math.min(1, (v - d.min) / (d.max - d.min)));
export const toReal = (d: ControlDef, n: number): number => d.min + Math.max(0, Math.min(1, n)) * (d.max - d.min);

/** A real value written for a person. Knobs read as their travel: a filter at rest is 50%. */
const hz = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`);

export function format(d: ControlDef, v: number): string {
  if (d.format) return d.format(v);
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
registerControl({ ...base, id: "mute", label: "mute", on: ["channel", "side"], kind: "switch", morph: true, family: "level", min: 0, max: 1, neutral: 0, unit: "onoff", snaps: true, tip: "Silences it." });
registerControl({ ...base, id: "solo", label: "solo", on: ["channel", "side"], kind: "switch", morph: true, family: "level", min: 0, max: 1, neutral: 0, unit: "onoff", snaps: true, tip: "Silences everything else." });
registerControl({ ...base, id: "pan", label: "pan", family: "mix", min: -1, max: 1, neutral: 0, tip: "Left to right." });
for (const [band, label, tip] of [
  ["low", "low", "Below 250 Hz. All the way down removes it."],
  ["mid", "mid", "250 Hz to 3 kHz."],
  ["high", "high", "Above 3 kHz."],
] as const) {
  registerControl({ ...base, id: `eq.${band}`, label, family: "tone", min: EQ_MIN, max: EQ_MAX, neutral: 0, unit: "dB", insert: { id: "eq", device: "eq3", param: band, params: {}, off: true, order: 20 }, tip });
}
registerControl({ ...base, id: "filter", label: "filter", on: ["channel", "master"], family: "filter", min: -1, max: 1, neutral: 0, insert: { id: "filter", device: "filter", param: "amount", params: {}, off: true, order: 30 }, tip: "Left removes the highs, right removes the lows." });
registerControl({
  ...base,
  id: "echo",
  label: "echo out",
  on: ["channel", "master"],
  family: "space",
  min: 0,
  max: 1,
  neutral: 0,
  insert: { id: "echo", device: "echo", param: "send", params: { time: 5, feedback: 0.55, mix: 0.75, tone: -0.25, send: 0 }, off: true, order: 60 },
  tip: "Throws the sound into an echo that rings on after it.",
});
registerControl({ ...base, id: "xfade", label: "crossfader", on: ["master"], family: "mix", min: -1, max: 1, neutral: 0, tip: "Side A to side B." });
registerControl({ ...base, id: "tempo", label: "tempo", on: ["master"], family: "time", min: 0.5, max: 1.5, neutral: 1, unit: "x", tip: "Speed and pitch together, like vinyl." });
registerControl({ ...base, id: "jump", label: "jump", on: ["side", "master"], kind: "jump", family: "time", min: 0, max: 3600, neutral: 0, unit: "s", snaps: true, tip: "Moves the playhead." });
registerControl({ ...base, id: "loop", label: "loop", on: ["side", "master"], kind: "switch", family: "time", min: 0, max: 120, neutral: 0, unit: "s", snaps: true, tip: "Goes round the same stretch." });
registerControl({ ...base, id: "play", label: "play", on: ["master"], kind: "step", family: "time", min: 0, max: 1, neutral: 1, unit: "onoff", tip: "Stop and go." });

// ---------- what the mixer does for her: logged, not drawn (blocks/live-audio/auto.ts) ----------

const own = { on: ["channel"] as readonly Place[], kind: "step" as const, family: "mix" as const, unit: "%" as const, hidden: true, morph: false, tip: "" };
registerControl({ ...own, id: "auto.db", label: "making room", min: -60, max: 0, neutral: 0, unit: "dB" });
registerControl({ ...own, id: "auto.low", label: "bass out of the way", min: 0, max: 1, neutral: 0 });
registerControl({ ...own, id: "in", label: "on stage", min: 0, max: 1, neutral: 1, unit: "onoff" });
registerControl({ ...own, id: "to", label: "moved", min: 0, max: 100000, neutral: 0 });
registerControl({ ...own, id: "shift", label: "moved along", min: 0, max: 36000, neutral: 0, unit: "s" });
registerControl({ ...own, id: "fit", label: "in tempo", min: 0, max: 9999, neutral: 0 });
registerControl({ ...own, id: "semis", label: "tuned", min: -12, max: 12, neutral: 0 });
registerControl({ ...own, on: ["side"], id: "deck", engine: "tempo", label: "stream play", min: 0, max: 1, neutral: 1, unit: "onoff" });

// ---------- Rewind: the whole sound pulled back like a record (storeRewind.ts) ----------

const brake = (param: string) => ({ id: "brake", device: "tape", param, params: { up: 0.02 }, off: true, order: 95 });
registerControl({ on: ["master"], id: "brake", label: "rewind", kind: "step", family: "time", min: 0, max: 1, neutral: 0, unit: "onoff", morph: false, insert: brake("stop"), tip: "Pulls the record back to a halt." });
registerControl({ on: ["master"], id: "brake.down", label: "rewind time", kind: "step", family: "time", min: 0.05, max: 4, neutral: 0.7, unit: "s", morph: false, hidden: true, insert: brake("down"), tip: "" });

// ---------- Bend ----------

const master = { on: ["master"] as readonly Place[], kind: "knob" as const, unit: "%" as const };
const onoff = { min: 0, max: 1, neutral: 0, unit: "onoff" as const, kind: "switch" as const };

const trade = (param: string) => ({ id: "trade", device: "trade", param, params: {}, off: true, order: 40, fan: true });
registerControl({ ...master, ...onoff, id: "trade", label: "trade", family: "mix", morph: true, snaps: true, insert: trade("on"), tip: "Swaps the two sides by frequency: one keeps the bottom, the other the top." });
registerControl({ ...master, id: "trade.split", label: "trade split", family: "mix", min: 0, max: 1, neutral: 0.5, insert: trade("split"), format: (v) => hz(40 * Math.pow(400, v)), tip: "Where one side hands over to the other." });
registerControl({ ...master, ...onoff, kind: "step", id: "trade.flip", label: "trade flip", family: "mix", morph: true, insert: trade("flip"), format: (v) => (v >= 0.5 ? "A on top" : "B on top"), tip: "Which side sits on top." });

registerControl({ ...master, id: "tension", label: "tension", family: "filter", min: 0, max: 100, neutral: 0, morph: false, insert: { id: "tension", device: "tension", param: "amount", params: {}, off: true, order: 70, aux: "drums" }, tip: "Filter, room, width and a drum roll on one lever. Lets go on the downbeat." });

const freeze = (param: string) => ({ id: "freeze", device: "freeze", param, params: {}, order: 80 });
registerControl({ ...master, ...onoff, id: "freeze.hold", label: "freeze", family: "space", morph: false, insert: freeze("hold"), tip: "Holds the sound of this instant." });
registerControl({ ...master, kind: "step", id: "freeze.note", label: "freeze note", family: "space", min: -12, max: 12, neutral: 0, morph: false, insert: freeze("note"), format: (v) => `${v > 0 ? "+" : ""}${Math.round(v)} st`, tip: "Plays the held sound higher or lower." });
registerControl({ ...master, id: "freeze.level", label: "freeze level", family: "space", min: 0, max: 1, neutral: 0.95, morph: false, insert: freeze("level"), tip: "How loud the held sound is." });
registerControl({ ...master, id: "freeze.over", label: "freeze over", family: "space", min: 0, max: 1, neutral: 0.7, morph: false, insert: freeze("over"), tip: "How far the held sound pushes the music aside." });

/** Channel names for sentences ("Music groove from Drums"); the board keeps them current. */
export const channelNames: string[] = [];
const groove = (param: string) => ({ id: "groove", device: "groove-steal", param, params: {}, off: true, order: 10, aux: "channels" as const });
registerControl({ ...master, on: ["channel"], id: "groove", label: "groove", family: "time", min: 0, max: 1, neutral: 0, morph: true, insert: groove("amount"), tip: "Opens and closes to another part's rhythm." });
registerControl({ ...master, on: ["channel"], kind: "step", id: "groove.from", label: "groove from", family: "time", min: 0, max: 7, neutral: 0, morph: true, insert: groove("from"), format: (v) => channelNames[Math.round(v)] ?? `part ${Math.round(v) + 1}`, tip: "Whose rhythm." });

registerControl({ ...master, on: ["channel"], id: "density", label: "density", family: "time", min: -1, max: 1, neutral: 0, morph: true, insert: { id: "density", device: "density", param: "amount", params: {}, off: true, order: 12 }, format: (v) => (Math.abs(v) < 0.005 ? "as played" : v < 0 ? `${Math.round(-v * 100)}% fewer hits` : `${Math.round(v * 100)}% doubled`), tip: "Left drops the weakest hits, right doubles the strongest." });

registerControl({ ...master, id: "memory", label: "memory", family: "space", min: 0, max: 1, neutral: 0, morph: true, insert: { id: "memory", device: "memory", param: "amount", params: {}, order: 90 }, tip: "Brings back what was played 8 bars ago, underneath." });

// The pad itself does nothing to the sound: what it moves is logged beside it.
for (const axis of ["x", "y"] as const) registerControl({ ...master, id: `morph.${axis}`, label: `morph ${axis}`, family: "mix", min: 0, max: 1, neutral: 0.5, hidden: true, tip: "" });

// Geode, on a channel or on everything. It comes in dry.
const geode = (param: string) => ({ id: "geode", device: "geode", param, params: { crack: 0 }, off: true, order: 50 });
const geodeDef = device("geode");
for (const p of geodeDef?.params ?? []) {
  const stepped = p.scale === "choice" || p.scale === "toggle";
  registerControl({
    id: `geode.${p.id}`,
    label: `crystal ${p.label.toLowerCase()}`,
    on: ["channel", "master"],
    kind: stepped ? "step" : "knob",
    family: "space",
    min: p.min,
    max: p.max,
    neutral: p.id === "crack" ? 0 : p.def,
    unit: "%",
    format: p.scale === "toggle" ? (v) => (v >= 0.5 ? "on" : "off") : p.choices ? (v) => p.choices![Math.round(v - p.min)] ?? "" : p.unit === "Hz" ? hz : p.id === "facets" ? (v) => `${Math.round(v)}` : undefined,
    insert: geode(p.id),
    tip: p.tip ?? "",
  });
}
for (const t of geodeDef?.triggers ?? []) {
  registerControl({ id: `geode!${t.id}`, label: t.id === "shatter" ? "crystals struck" : "crystal struck", on: ["channel", "master"], kind: "jump", family: "space", min: 0, max: 1, neutral: 0, unit: "%", morph: false, insert: geode(`!${t.id}`), tip: t.tip ?? "" });
}
