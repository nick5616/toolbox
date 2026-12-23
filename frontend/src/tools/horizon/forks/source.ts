/**
 * Where the three ways come from. Until the planner is merged this stands in for
 * it: swap these two functions for HorizonService.Forks / ThreeFromHere.
 */
import { blocksOf, newId, NO_STAGE, songBars, type Block, type Doc, type Path, type Stage } from "../model";

export interface Branch {
  path: Path;
  /** Where to start hearing it: four bars before the split. */
  from: number;
}

function lift(d: Doc, atBar: number, len: number): Block[] {
  const from = Math.max(0, atBar - len);
  const out: Block[] = [];
  for (let at = atBar; at < atBar + len; at += Math.max(4, atBar - from)) {
    for (const b of blocksOf(d)) {
      const a = Math.max(b.bar, from);
      const z = Math.min(b.bar + b.bars, atBar, from + atBar + len - at);
      if (z - a < 0.5 || b.muted) continue;
      out.push({ ...structuredClone(b), id: newId("f"), bar: at + (a - from), bars: z - a, offset: b.loop ? b.offset : b.offset + (a - b.bar), bloom: [], gain: [], moves: [], stage: NO_STAGE, fadeIn: 0, fadeOut: 0 });
    }
    if (atBar <= from) break;
  }
  return out;
}

function branch(d: Doc, atBar: number, kind: string, len: number, seed: number, reason: string, blocks: Block[]): Branch {
  const path: Path = { id: newId("path"), parentId: d.activeId, atBar, kind, seed, bars: atBar + len, blocks, sections: [{ id: newId("s"), name: kind, bar: atBar, bars: len, color: "" }], locked: [], reason };
  return { path, from: Math.max(0, atBar - 4) };
}

function ways(d: Doc, atBar: number, seed: number, len: number): Branch[] {
  const name = (id: string) => d.parts.find((p) => p.id === id)?.name ?? "a sound";
  const role = (id: string) => d.parts.find((p) => p.id === id)?.role ?? "";
  const base = lift(d, atBar, len);
  const ids = [...new Set(base.map((b) => b.source))];
  const resting = d.parts.filter((p) => !ids.includes(p.id) && p.bars > 0);
  const pick = <T>(list: T[], k: number): T | undefined => list[(seed + k) % Math.max(1, list.length)];
  const curve = (b: Block, a: number, z: number) => ({ ...b, bloom: [{ at: 0, v: a }, { at: b.bars, v: z }] });

  const grow = pick(ids.filter((i) => role(i) !== "drums"), 0) ?? ids[0] ?? "";
  const stay = base.map((b) => (b.source === grow ? curve(b, 3, seed % 2 ? 4 : 2.2) : b));

  const enter = pick(resting, 1);
  const leave = pick(ids, 1) ?? "";
  const turn = enter
    ? [...base, ...base.slice(0, 1).map((b) => ({ ...b, id: newId("f"), source: enter.id, bar: atBar, bars: len, offset: 0, loop: true }))]
    : base.filter((b) => b.source !== leave || b.bar < atBar);

  const keep = pick(ids.filter((i) => i !== grow), 2) ?? grow;
  const stages: Stage[] = ["pressed", "roots", "gone-to-seed"] as Stage[];
  const leap = base.map((b) =>
    b.source === keep ? curve(b, 4, 4) : role(b.source) === "drums" ? { ...b, speed: 0.5 } : { ...b, stage: stages[seed % 3] as Stage },
  );

  return [
    branch(d, atBar, "stay", len, seed, `${name(grow)} keeps going and slowly changes.`, stay),
    branch(d, atBar, "turn", len, seed + 1, enter ? `${enter.name} walks in.` : `${name(leave)} steps out.`, turn),
    branch(d, atBar, "leap", len, seed + 2, `Only ${name(keep)} stays itself. The rest is memory.`, leap),
  ];
}

export async function forks(d: Doc, atBar: number, seed: number): Promise<Branch[]> {
  return ways(d, atBar, seed, seed % 2 ? 8 : 16);
}

export async function endings(d: Doc, atBar: number, seed: number): Promise<Branch[]> {
  const rest = Math.max(8, Math.min(16, songBars(d) - atBar));
  return ways(d, atBar, seed, rest).map((b, i) => ({
    ...b,
    path: { ...b.path, kind: "ending", reason: `Ending ${i + 1}: ${b.path.reason}`, blocks: b.path.blocks.map((k) => (k.bar + k.bars >= b.path.bars - 0.01 ? { ...k, fadeOut: Math.min(k.bars, 4 + 2 * i) } : k)) },
  }));
}
