/** Jam as a Deep End picture sees it. */
import type { DeepFrame, DeepHost, DeepPart } from "@/blocks/deep/types";
import { jamBoard, useJam, type Channel } from "../store";
import { insertId, DEVICE } from "./controls";

const COLOURS: Record<string, string> = { "lead-vocal": "#ff5d62", vocals: "#ff5d62", drums: "#dfe3f8", bass: "#4ea1ff", music: "#ffc24e" };
const SPARE = ["#b58cff", "#52dfc0", "#ff9ad5", "#ffa46b", "#6fe3ff"];

export const colourOf = (c: Pick<Channel, "role">, i: number): string => COLOURS[c.role] ?? SPARE[i % SPARE.length]!;

export function hostFor(seed: number): DeepHost {
  return {
    seed,
    get: (control) => jamBoard().held("master", control),
    set: (control, value) => jamBoard().set("master", control, value),
    fire: (trigger) => jamBoard().set("master", trigger, 1),
  };
}

export function frameOf(short: string, t: number, dt: number): DeepFrame {
  const state = useJam.getState();
  const engine = jamBoard().engine;
  const st = engine?.state();
  const parts: DeepPart[] = state.channels.slice(0, 8).map((c, index) => ({
    index,
    name: c.name,
    role: c.role,
    color: colourOf(c, index),
    level: engine?.levels(c.id).rms ?? 0,
  }));
  const id = insertId(short);
  const fan = DEVICE[short]?.fan;
  return {
    t,
    dt,
    playing: state.playing,
    beat: st?.beat ?? 0,
    bpm: st?.bpm || state.tempoBpm,
    parts,
    master: engine?.levels("master").rms ?? 0,
    meters(part) {
      const c = part === undefined ? undefined : state.channels[part];
      if (fan && !c) return null;
      return engine?.meters(`${fan ? c!.id : "master"}/${id}`) ?? null;
    },
  };
}
