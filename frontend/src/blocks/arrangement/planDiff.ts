/**
 * Changing a plan while it plays, with no gap and no click. The mixer
 * crossfades a lane's clips when they change, but a lane or a device that
 * appears or vanishes would cut in. So: new ones are first put in empty and
 * bypassed (`prime`), and ones that leave stay behind, empty and bypassed.
 */
import type { SoundInsert, SoundLane, SoundPlan } from "../live-audio/types";

/** arrange.SoundPlan from the bindings (lists may be null) or the mixer's own. */
export type PlanInput = SoundPlan | BoundPlan;
type Loose<T> = T extends (infer U)[] ? Loose<U>[] | null : T extends object ? { [K in keyof T]: Loose<T[K]> } : T;
type BoundPlan = Loose<SoundPlan>;

const list = <T>(v: T[] | null | undefined): T[] => v ?? [];

function insertOf(i: SoundInsert): SoundInsert {
  const curves: SoundInsert["curves"] = {};
  for (const [k, v] of Object.entries(i.curves ?? {})) curves[k] = list(v);
  return { ...i, params: i.params ?? {}, curves, aux: list(i.aux) };
}

/** The plan with every list present. */
export function normalizePlan(plan: PlanInput): SoundPlan {
  const p = plan as SoundPlan;
  return {
    ...p,
    buffers: list(p.buffers),
    lanes: list(p.lanes).map((l) => ({
      ...l,
      clips: list(l.clips).map((c) => ({ ...c, env: list(c.env) })),
      inserts: list(l.inserts).map(insertOf),
      duck: list(l.duck),
    })),
    master: list(p.master).map(insertOf),
    events: list(p.events),
    chords: list(p.chords).map((c) => ({ ...c, notes: list(c.notes) })),
  };
}

export interface LiveSet {
  target: string;
  control: string;
  value: number;
}

export interface PlanStep {
  /** Send first, then wait a moment (null: nothing new to introduce). */
  prime: SoundPlan | null;
  full: SoundPlan;
  /** Fader and pan changes, to glide to. */
  sets: LiveSet[];
}

/** What the mixer was last asked for, by lane. */
export interface Strips {
  [lane: string]: { gain: number; pan: number };
}

export const stripsOf = (plan: SoundPlan): Strips => Object.fromEntries(plan.lanes.map((l) => [l.id, { gain: l.gainDb, pan: l.pan }]));

function mergeChain(before: readonly SoundInsert[], next: readonly SoundInsert[]): { full: SoundInsert[]; prime: SoundInsert[]; added: boolean } {
  const had = new Set(before.map((i) => `${i.id}\n${i.device}`));
  const has = new Set(next.map((i) => i.id));
  let added = false;
  const prime: SoundInsert[] = [];
  for (const i of next) {
    if (had.has(`${i.id}\n${i.device}`)) prime.push(i);
    else {
      added = true;
      prime.push({ ...i, off: true });
    }
  }
  const gone = before.filter((i) => !has.has(i.id)).map((i) => ({ ...i, off: true }));
  return { full: [...next, ...gone], prime: [...prime, ...gone], added };
}

/**
 * From what is playing (`before`, as last sent) to `next`. `strips` holds the
 * faders asked for so far and is brought up to date.
 */
export function stepPlan(before: SoundPlan, next: SoundPlan, strips: Strips): PlanStep {
  const old = new Map(before.lanes.map((l) => [l.id, l]));
  const sets: LiveSet[] = [];
  let added = false;
  const full: SoundLane[] = [];
  const prime: SoundLane[] = [];
  for (const l of next.lanes) {
    const was = old.get(l.id);
    old.delete(l.id);
    const chain = mergeChain(was?.inserts ?? [], l.inserts);
    added ||= !was || chain.added;
    if (was) {
      const now = strips[l.id] ?? { gain: was.gainDb, pan: was.pan };
      if (now.gain !== l.gainDb) sets.push({ target: l.id, control: "gain", value: l.gainDb });
      if (now.pan !== l.pan) sets.push({ target: l.id, control: "pan", value: l.pan });
    }
    strips[l.id] = { gain: l.gainDb, pan: l.pan };
    // The mixer jumps when the plan's fader moves, so the plan keeps the old one.
    const kept = was ? { gainDb: was.gainDb, pan: was.pan } : {};
    full.push({ ...l, ...kept, inserts: chain.full });
    prime.push(was ? { ...l, ...kept, inserts: chain.prime } : { ...l, clips: [], inserts: chain.prime });
  }
  for (const l of old.values()) {
    const silent = { ...l, clips: [] };
    full.push(silent);
    prime.push(silent);
  }
  const master = mergeChain(before.master, next.master);
  added ||= master.added;
  // Buffers of the plan before stay listed, for tails still reading them.
  return {
    prime: added ? { ...next, lanes: prime, master: master.prime } : null,
    full: { ...next, lanes: full, master: master.full },
    sets,
  };
}

/** Whether lane `id` ("drums/kit#2") is meant by `key`: the id, its part or its source. */
export function laneMatches(id: string, key: string): boolean {
  if (id === key) return true;
  const slash = id.indexOf("/");
  if (slash < 0) return false;
  const source = id.slice(slash + 1).replace(/#\d+$/, "");
  return id.slice(0, slash) === key || source === key || `${id.slice(0, slash)}/${source}` === key;
}
