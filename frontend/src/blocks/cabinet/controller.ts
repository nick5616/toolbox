/**
 * What an effect window talks to. A host (Cabinet, Jam's stage, a strip in
 * Horizon or Overprint) says where a control change goes and what the sound is
 * doing; the controller keeps the values, the undo history and the preset.
 */
import type { Levels, ParamDef } from "../live-audio/types";
import { clampParam, fullParams } from "./params";
import type { EffectDef, Preset, SceneHost } from "./types";

export type Phase = "start" | "move" | "end";

export interface EffectValues {
  params: Record<string, number>;
  seed: number;
  /** The preset in use ("" = your own). */
  preset: string;
  off: boolean;
}

export interface EffectClock {
  /** Sound time in seconds; stands still when nothing plays. */
  t: number;
  playing: boolean;
  beat: number;
  bpm: number;
}

/** The host's side: everything is a plain function, so Jam can log each call. */
export interface EffectWiring {
  /** A knob moved. `control` is "<param>", "!<trigger>" or "off". */
  send(control: string, value: number): void;
  levels(): { in: Levels; out: Levels };
  /** The device's meter() numbers (null until it ran). */
  meters(): Float32Array | null;
  clock(): EffectClock;
  /** The values changed: save them. `gesture` is false while a knob is mid-drag. */
  changed?(values: EffectValues, gesture: boolean): void;
}

export interface EffectController {
  readonly effect: EffectDef;
  values(): EffectValues;
  subscribe(cb: () => void): () => void;
  get(param: string): number;
  set(param: string, value: number, phase?: Phase): void;
  /** Several knobs at once (a preset, a surprise): one undo step. */
  apply(params: Readonly<Record<string, number>>, preset?: string, seed?: number): void;
  usePreset(preset: Preset): void;
  surprise(seed?: number): void;
  reset(): void;
  trigger(id: string, value?: number): void;
  setOff(off: boolean): void;
  press(reducedMotion: boolean): void;
  release(reducedMotion: boolean): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  levels(): { in: Levels; out: Levels };
  meters(): Float32Array | null;
  clock(): EffectClock;
  sceneHost(reducedMotion: boolean): SceneHost;
}

export const SILENT: Levels = { rms: 0, peak: 0, low: 0, mid: 0, high: 0 };

interface Snapshot {
  params: Record<string, number>;
  seed: number;
  preset: string;
}

const LIMIT = 100;

export function createEffectController(effect: EffectDef, initial: Partial<EffectValues>, wiring: EffectWiring): EffectController {
  const defs = new Map<string, ParamDef>(effect.dsp.params.map((p) => [p.id, p]));
  let v: EffectValues = {
    params: fullParams(effect.dsp.params, initial.params ?? {}),
    seed: initial.seed ?? 1,
    preset: initial.preset ?? "",
    off: initial.off ?? false,
  };
  const listeners = new Set<() => void>();
  const past: Snapshot[] = [];
  const future: Snapshot[] = [];
  let gesture = 0;
  let surprises = initial.seed ?? 1;

  const snap = (): Snapshot => ({ params: v.params, seed: v.seed, preset: v.preset });
  const remember = () => {
    past.push(snap());
    if (past.length > LIMIT) past.shift();
    future.length = 0;
  };
  const commit = (next: EffectValues, mid = false) => {
    v = next;
    listeners.forEach((l) => l());
    wiring.changed?.(v, !mid);
  };
  const restore = (s: Snapshot) => {
    for (const [id, value] of Object.entries(s.params)) if (v.params[id] !== value) wiring.send(id, value);
    commit({ ...v, ...s });
  };

  const c: EffectController = {
    effect,
    values: () => v,
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    get: (id) => v.params[id] ?? defs.get(id)?.def ?? 0,
    set(id, value, phase = "move") {
      const def = defs.get(id);
      if (!def) return;
      if (phase === "start") {
        if (gesture === 0) remember();
        gesture++;
      }
      const next = clampParam(def, value);
      const changed = next !== v.params[id];
      // a lone change (wheel, key, typing) is its own undo step
      if (changed && phase === "move" && gesture === 0) remember();
      if (changed) {
        wiring.send(id, next);
        v = { ...v, params: { ...v.params, [id]: next }, preset: "" };
        listeners.forEach((l) => l());
      }
      if (phase === "end") gesture = Math.max(0, gesture - 1);
      if (gesture === 0) wiring.changed?.(v, true);
      else wiring.changed?.(v, false);
    },
    apply(params, preset = "", seed) {
      remember();
      const next = { ...v.params };
      for (const [id, value] of Object.entries(params)) {
        const def = defs.get(id);
        if (!def) continue;
        next[id] = clampParam(def, value);
        if (next[id] !== v.params[id]) wiring.send(id, next[id]!);
      }
      commit({ ...v, params: next, preset, seed: seed ?? v.seed });
    },
    usePreset(p) {
      c.apply(fullParams(effect.dsp.params, p.params), p.id, p.seed);
    },
    surprise(seed) {
      surprises = seed ?? (Math.imul(surprises, 1664525) + 1013904223) >>> 0;
      c.apply(effect.surprise(surprises), "", surprises);
    },
    reset() {
      const first = effect.presets[0];
      if (first) c.usePreset(first);
    },
    trigger(id, value = 1) {
      wiring.send(`!${id}`, value);
    },
    setOff(off) {
      wiring.send("off", off ? 1 : 0);
      commit({ ...v, off });
    },
    press(reducedMotion) {
      effect.big.press(c.sceneHost(reducedMotion));
    },
    release(reducedMotion) {
      effect.big.release?.(c.sceneHost(reducedMotion));
    },
    undo() {
      const s = past.pop();
      if (!s) return;
      future.push(snap());
      restore(s);
    },
    redo() {
      const s = future.pop();
      if (!s) return;
      past.push(snap());
      restore(s);
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    levels: () => wiring.levels(),
    meters: () => wiring.meters(),
    clock: () => wiring.clock(),
    sceneHost(reducedMotion) {
      return {
        get: c.get,
        set: (id, value, phase) => c.set(id, value, phase),
        trigger: (id, value) => c.trigger(id, value),
        reducedMotion,
        get seed() {
          return v.seed;
        },
      };
    },
  };
  return c;
}
