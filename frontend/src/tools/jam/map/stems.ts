/** What a stem of a take holds, and what it can't. */
import type { SoundPlan } from "@/blocks/live-audio/types";
import { control } from "../controls";

/**
 * The plan that yields one part as it sounded in the mix before anything done to
 * the whole mix: the part itself, the parts its effects listen to (Groove steal)
 * and any part that was soloed (so it falls silent when it did).
 */
export function stemPlan(plan: SoundPlan, lane: string): SoundPlan {
  const need = new Set<string>();
  const add = (id: string) => {
    const l = plan.lanes.find((x) => x.id === id);
    if (!l || need.has(id)) return;
    need.add(id);
    for (const i of l.inserts) i.aux.forEach(add);
    for (const d of l.duck) add(d.key);
  };
  add(lane);
  for (const e of plan.events) if (e.control === "solo" && e.value >= 0.5) add(e.target);
  return { ...plan, lanes: plan.lanes.filter((l) => need.has(l.id)), master: [], mix: false, stems: true };
}

/** The moves of a take that happen on the whole mix, and so are in no stem. */
export function masterOnly(moves: ReadonlyArray<{ target: string; control: string; off?: boolean }>): string[] {
  const names = new Set<string>();
  for (const m of moves) {
    const def = control(m.control);
    if (m.off || m.target !== "master" || !def?.insert || def.insert.fan || def.hidden) continue;
    names.add(def.label);
  }
  return [...names];
}
