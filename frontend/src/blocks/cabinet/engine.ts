/**
 * The controller for an insert that is playing on a LiveEngine: every touch
 * becomes `engine.set(target, "<insertId>.<control>")`, which the engine logs.
 */
import type { LiveEngine } from "../live-audio/types";
import { createEffectController, SILENT, type EffectController, type EffectValues } from "./controller";
import type { EffectDef } from "./types";

export interface EngineInsert {
  engine: LiveEngine;
  /** Lane id, side "a"/"b" or "master". */
  target: string;
  insertId: string;
  /** Where the dry sound can be measured (default: the target). */
  inputTarget?: string;
}

export function engineController(effect: EffectDef, at: EngineInsert, initial: Partial<EffectValues> = {}, changed?: (v: EffectValues, gesture: boolean) => void): EffectController {
  const { engine, target, insertId } = at;
  return createEffectController(effect, initial, {
    send: (control, value) => engine.set(target, control.startsWith("!") ? `${insertId}${control}` : `${insertId}.${control}`, value),
    levels: () => ({ in: engine.levels(at.inputTarget ?? target) ?? SILENT, out: engine.levels(target) ?? SILENT }),
    meters: () => engine.meters(insertId),
    clock: () => {
      const s = engine.state();
      return { t: s.sec, playing: s.playing, beat: s.beat, bpm: s.bpm };
    },
    changed,
  });
}
