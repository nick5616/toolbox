/**
 * The Deep End's controls: each instrument's device stands where it works (on
 * every channel, one hand turning all the copies, or on the whole mix), starts
 * switched in and passes sound through untouched until something is chosen. So
 * a device that needs to have been listening already has. Every touch is an
 * ordinary control of the board: logged, mapped, replayed, and put back by
 * Panic. Imported before any sound plan is made.
 */
import { GEARS } from "@/blocks/dsp/gearbox/dsp";
import { device } from "@/blocks/dsp/registry";
import type { Family, MoveKind } from "@/blocks/performance/types";
import { channelNames, registerControl, type InsertSpec } from "../controls";

interface Where {
  device: string;
  /** On every channel (turned from "master"), or on the whole mix. */
  fan?: boolean;
  /** Hears every channel. */
  hears?: boolean;
  order: number;
}

export const DEVICE: Record<string, Where> = {
  couples: { device: "couples", fan: true, hears: true, order: 58 },
  skin: { device: "skin-swap", fan: true, hears: true, order: 5 },
  phone: { device: "telephone", fan: true, order: 6 },
  familiar: { device: "familiar", hears: true, order: 96 },
  seance: { device: "seance", order: 94 },
  door: { device: "wrong-door", order: 93 },
  spill: { device: "spill", order: 3 },
  gear: { device: "gearbox", order: 2 },
  undertow: { device: "undertow", order: 92 },
  line: { device: "washing-line", fan: true, order: 56 },
};

export const insertId = (short: string): string => `dx-${short}`;
const spec = (short: string, param: string): InsertSpec => {
  const w = DEVICE[short]!;
  return { id: insertId(short), device: w.device, param, params: {}, order: w.order, fan: w.fan, aux: w.hears ? "channels" : undefined };
};

const who = (v: number) => (v < 0 ? "nobody" : (channelNames[Math.round(v)] ?? `part ${Math.round(v) + 1}`));
const pct = (v: number) => `${Math.round(v * 100)}%`;

interface Extra {
  kind?: MoveKind;
  family?: Family;
  neutral?: number;
  format?: (v: number) => string;
}

/** "couples.room" turns the param "room" of the device standing for "couples". */
function add(id: string, label: string, extra: Extra = {}): void {
  const [short, param] = id.split(".") as [string, string];
  const def = device(DEVICE[short]!.device)?.params.find((p) => p.id === param);
  if (!def) return;
  const stepped = def.scale === "int" || def.scale === "toggle" || def.scale === "choice";
  registerControl({
    id,
    label,
    on: ["master"],
    kind: extra.kind ?? (stepped ? "step" : "knob"),
    family: extra.family ?? "mix",
    min: def.min,
    max: def.max,
    neutral: extra.neutral ?? def.def,
    unit: def.scale === "toggle" ? "onoff" : "%",
    morph: false,
    format: extra.format,
    insert: spec(short, param),
    tip: def.tip ?? "",
  });
}

/** A moment rather than a setting: "spill!knock". */
function moment(id: string, label: string): void {
  const [short, name] = id.split("!") as [string, string];
  const t = device(DEVICE[short]!.device)?.triggers?.find((x) => x.id === name);
  const w = DEVICE[short]!;
  registerControl({
    id,
    label,
    on: ["master"],
    kind: "jump",
    family: "time",
    min: 0,
    max: 1,
    neutral: 0,
    unit: "%",
    morph: false,
    insert: { ...spec(short, `!${name}`), fan: w.fan },
    format: () => "now",
    tip: t?.tip ?? "",
  });
}

add("couples.a", "couch, left seat", { format: who });
add("couples.b", "couch, right seat", { format: who });
add("couples.room", "room for each other", { family: "tone", format: pct });
add("couples.stick", "talking stick", { family: "tone", format: (v) => (Math.abs(v) < 0.02 ? "in the middle" : `${pct(Math.abs(v))} to the ${v < 0 ? "left" : "right"}`) });
add("couples.turns", "taking turns");

add("skin.body", "skin swap body", { family: "tone", format: who });
add("skin.skin", "borrowed skin", { family: "tone", format: who });
add("skin.wet", "skin worn", { family: "tone", format: pct });
add("skin.pieces", "skin piece size", { family: "tone", format: pct });

add("phone.who", "telephone hears", { family: "time", format: who });
add("phone.gen", "telephone listener", { family: "time", format: (v) => (Math.round(v) ? `number ${Math.round(v)}` : "the original") });
add("phone.chain", "telephone in order", { family: "time" });
moment("phone!redial", "telephone hung up");

add("familiar.appetite", "familiar's appetite", { family: "space", format: pct });
moment("familiar!treat", "familiar treated");
moment("familiar!shush", "familiar shushed");

add("seance.dim", "lights down", { family: "space", format: pct });
moment("seance!ask", "asked who's there");

add("door.walk", "walk down the corridor", { family: "space", format: (v) => ["the corridor", "next door to the party", "inside a violin", "under ice", "in a mouth"][Math.round(v)] ?? "" });

add("spill.tilt", "spill floor tilt", { family: "time", format: (v) => (Math.abs(v) < 0.02 ? "level" : `${pct(Math.abs(v))} ${v < 0 ? "left" : "right"}`) });
add("spill.bounce", "spill bounce", { family: "time", format: pct });
moment("spill!knock", "bar knocked over");

add("gear.gear", "gear", { family: "time", format: (v) => GEARS[Math.round(v)] ?? "" });
add("gear.clutch", "clutch", { kind: "switch", family: "time" });

add("undertow.beats", "sea pulled back", { family: "space", format: (v) => `${Math.round(v)} beats` });
add("undertow.depth", "undertow depth", { family: "space", format: pct });
moment("undertow!pull", "tide turned");

add("line.who", "washing line follows", { family: "space", format: who });
add("line.amount", "hung words", { family: "space", format: pct });
add("line.every", "peg spacing", { family: "space", format: (v) => ["1/8", "dotted 1/8", "1/4"][Math.round(v)] ?? "" });
