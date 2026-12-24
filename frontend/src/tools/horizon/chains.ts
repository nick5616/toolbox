/**
 * Each sound's own effect chain, on the whole way through the song. The window
 * hangs it on the plan's lanes itself, so a chain is heard at once without the
 * piece being planned again; an export gets the same from Go (chains.go: change
 * both).
 */
import type { SoundInsert, SoundPlan } from "@/blocks/live-audio/types";
import { device } from "@/blocks/dsp/registry";
import { copyOfChain, type Fx } from "@/blocks/rack/chain";
import type { Doc, Part } from "./model";

export const chainOf = (p: Part | undefined): Fx[] => p?.effects ?? [];

/** An empty chain leaves no trace in the piece. */
function withChain(p: Part, chain: Fx[]): Part {
  if (chain.length) return { ...p, effects: chain };
  const bare = { ...p };
  delete bare.effects;
  return bare;
}

export const setChain = (d: Doc, partId: string, chain: Fx[]): Doc => ({ ...d, parts: d.parts.map((p) => (p.id === partId ? withChain(p, chain) : p)) });

/** The same chain on other sounds, replacing theirs. */
export function copyChain(d: Doc, from: string, to: ReadonlySet<string>): Doc {
  const chain = chainOf(d.parts.find((p) => p.id === from));
  return { ...d, parts: d.parts.map((p) => (p.id !== from && to.has(p.id) ? withChain(p, copyOfChain(chain)) : p)) };
}

/** True when nothing but chains differs: the plan itself still holds. */
export function onlyChains(a: Doc, b: Doc): boolean {
  if (a.paths !== b.paths || a.activeId !== b.activeId || a.tempoBpm !== b.tempoBpm || a.key !== b.key || a.finish !== b.finish) return false;
  if (a.parts === b.parts) return true;
  return (
    a.parts.length === b.parts.length &&
    a.parts.every((p, i) => {
      const q = b.parts[i] as Part;
      if (p === q) return true;
      const keys = new Set([...Object.keys(p), ...Object.keys(q)]) as Set<keyof Part>;
      return [...keys].every((k) => k === "effects" || p[k] === q[k]);
    })
  );
}

export interface Turn {
  part: string;
  /** "<insert>.<knob>", as the mixer hears it. */
  control: string;
  value: number;
}

/**
 * The knobs that stand somewhere else now, and whether that is all that changed
 * (no device came, went, moved or was bypassed).
 */
export function turns(a: Part[], b: Part[]): { turns: Turn[]; knobsOnly: boolean } {
  const out: Turn[] = [];
  let knobsOnly = true;
  for (const q of b) {
    const before = chainOf(a.find((p) => p.id === q.id));
    const after = chainOf(q);
    if (before.length !== after.length || before.some((x, i) => x.id !== after[i]?.id || x.off !== after[i]?.off)) knobsOnly = false;
    for (const x of after) {
      const was = before.find((y) => y.id === x.id);
      if (!was || was === x) continue;
      for (const p of device(x.device)?.params ?? []) {
        const value = x.params[p.id] ?? p.def;
        if (value !== (was.params[p.id] ?? p.def)) out.push({ part: q.id, control: `${x.id}.${p.id}`, value });
      }
    }
  }
  return { turns: out, knobsOnly };
}

/** Which sound each lane of a plan carries. */
export interface LaneOf {
  id: string;
  source: string;
}

/**
 * The plan with every part's chain after whatever its blocks put on its lanes.
 * A part left as it is gets none. The plan given is not touched.
 */
export function chained(plan: SoundPlan, lanes: readonly LaneOf[], parts: readonly Part[]): SoundPlan {
  const byLane = new Map<string, SoundInsert[]>();
  for (const l of lanes) {
    const part = parts.find((p) => p.id === l.source);
    if (!part || part.leaveAs) continue;
    const inserts = chainOf(part).flatMap((x): SoundInsert[] => {
      const def = device(x.device);
      if (!def) return [];
      const params: Record<string, number> = {};
      for (const p of def.params) {
        const v = x.params[p.id];
        if (v !== undefined) params[p.id] = Math.max(p.min, Math.min(p.max, v));
      }
      return [{ id: x.id, device: x.device, off: x.off, params, curves: {}, aux: [], fromSec: 0, toSec: 0, seed: plan.seed }];
    });
    if (inserts.length) byLane.set(l.id, inserts);
  }
  if (!byLane.size) return plan;
  return { ...plan, lanes: plan.lanes.map((l) => (byLane.has(l.id) ? { ...l, inserts: [...l.inserts, ...(byLane.get(l.id) ?? [])] } : l)) };
}
