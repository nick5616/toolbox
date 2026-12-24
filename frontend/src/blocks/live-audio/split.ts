/**
 * A render of stems shared out over several workers: every lane is worked out
 * by itself, so each worker can take some of them. A lane that ducks under
 * another, or whose device hears one, takes that one along to listen to.
 */
import type { SoundPlan } from "./types";

export interface PlanPart {
  plan: SoundPlan;
  /** For each lane of `plan`: its output in the whole render, or -1 when it only came along. */
  outputs: number[];
}

/** How many workers a render of this many lanes is worth. */
export function sharesFor(plan: SoundPlan, cores: number): number {
  if (!plan.stems || plan.mix || plan.events.length) return 1;
  return Math.max(1, Math.min(4, Math.floor(cores / 3), Math.floor(plan.lanes.length / 3)));
}

export function splitPlan(plan: SoundPlan, shares: number): PlanPart[] {
  if (shares < 2) return [{ plan, outputs: plan.lanes.map((_, i) => i) }];
  const byId = new Map(plan.lanes.map((l, i) => [l.id, i]));
  const needs = (i: number, into: Set<number>): Set<number> => {
    if (into.has(i)) return into;
    into.add(i);
    const l = plan.lanes[i]!;
    for (const id of [...l.duck.map((d) => d.key), ...l.inserts.flatMap((x) => x.aux)]) {
      const k = byId.get(id);
      if (k !== undefined) needs(k, into);
    }
    return into;
  };
  const cost = plan.lanes.map((l) => l.clips.reduce((n, c) => n + c.sec, 0) * (1 + l.inserts.length));
  const parts = Array.from({ length: shares }, () => ({ own: new Set<number>(), all: new Set<number>(), cost: 0 }));
  for (const i of plan.lanes.map((_, k) => k).sort((a, b) => cost[b]! - cost[a]!)) {
    const extra = (p: (typeof parts)[number]) => [...needs(i, new Set())].reduce((n, k) => n + (p.all.has(k) ? 0 : cost[k]!), 0);
    const best = parts.reduce((a, b) => (b.cost + extra(b) < a.cost + extra(a) ? b : a));
    best.cost += extra(best);
    best.own.add(i);
    needs(i, best.all);
  }
  return parts
    .filter((p) => p.own.size)
    .map((p) => {
      const lanes = [...p.all].sort((a, b) => a - b);
      const used = new Set(lanes.flatMap((i) => plan.lanes[i]!.clips.map((c) => c.buffer)));
      return { plan: { ...plan, lanes: lanes.map((i) => plan.lanes[i]!), buffers: plan.buffers.filter((b) => used.has(b.id)) }, outputs: lanes.map((i) => (p.own.has(i) ? i : -1)) };
    });
}
