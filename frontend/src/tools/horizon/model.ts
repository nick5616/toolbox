/**
 * A Horizon piece in the window: the Go document with its lists never null,
 * and every edit as a pure function (old document in, new document out).
 */
import type { Fx } from "@/blocks/rack/chain";
import { Arrange, type Horizon } from "@/lib/api";

export type Role = Arrange.Role;
export type Stage = Arrange.Stage;
export type CurvePoint = Arrange.CurvePoint;
export type Point = Arrange.Point;

export interface Effect extends Omit<Arrange.EffectUse, "params" | "curves"> {
  params: Record<string, number>;
  curves: Record<string, CurvePoint[]>;
}
export interface Block extends Omit<Arrange.Block, "gain" | "bloom" | "moves" | "effects" | "onPurpose"> {
  gain: CurvePoint[];
  bloom: CurvePoint[];
  moves: Arrange.Move[];
  effects: Effect[];
  onPurpose: Arrange.Promise[];
}
export interface Part extends Omit<Horizon.Part, "friends" | "grid" | "effects"> {
  friends: string[];
  grid: Arrange.Grid;
  /** Its own chain, on the whole way through (chains.ts). Absent = none. */
  effects?: Fx[];
}
export interface Path extends Omit<Horizon.Path, "blocks" | "sections" | "locked"> {
  blocks: Block[];
  sections: Arrange.Section[];
  locked: string[];
}
export interface Doc extends Omit<Horizon.Document, "horizon" | "parts" | "paths" | "ghosts" | "plots" | "onPurpose" | "dares" | "pathNames" | "pin"> {
  horizon: Point[];
  parts: Part[];
  paths: Path[];
  ghosts: Horizon.GhostRef[];
  plots: Horizon.Plot[];
  onPurpose: Arrange.Promise[];
  dares: Horizon.DareUse[];
  pathNames: Record<string, string>;
  pin: (Omit<Horizon.Pin, "parts"> & { parts: string[] }) | null;
}

/** Before a stroke is drawn, everything gathered loops across this much silk. */
export const GATHER_BARS = 128;
export const DIAL_BLOOM = 3;
export const DIAL_STAGES: Stage[] = ["seed", "sprout", "bud", "bloom", "overgrown"] as Stage[];
export const OFF_STAGES: Stage[] = ["gone-to-seed", "pressed", "roots"] as Stage[];
export const NO_STAGE = "" as Stage;

/** SPEC "Bloom": one line each. */
export const STAGE_WORDS: Record<string, { name: string; line: string }> = {
  seed: { name: "Seed", line: "One note or hit, alone, with space around it" },
  sprout: { name: "Sprout", line: "Only its strongest notes" },
  bud: { name: "Bud", line: "The whole part, close, narrow and dark" },
  bloom: { name: "Bloom", line: "Exactly as it was made" },
  overgrown: { name: "Overgrown", line: "Wide, doubled, extra hits, starting to distort" },
  "gone-to-seed": { name: "Gone to seed", line: "Scattered fragments and reversed tails" },
  pressed: { name: "Pressed", line: "Flat and small, like a memory of the part" },
  roots: { name: "Roots", line: "Only its shadow: low end and room, no direct sound" },
};

export const newId = (prefix: string): string => `${prefix}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;

const list = <T>(v: T[] | null | undefined): T[] => v ?? [];

export function normBlock(b: Arrange.Block): Block {
  return {
    ...b,
    gain: list(b.gain),
    bloom: list(b.bloom),
    moves: list(b.moves),
    effects: list(b.effects).map((e) => ({
      ...e,
      params: Object.fromEntries(Object.entries(e.params ?? {}).map(([k, v]) => [k, v ?? 0])),
      curves: Object.fromEntries(Object.entries(e.curves ?? {}).map(([k, v]) => [k, v ?? []])),
    })),
    onPurpose: list(b.onPurpose),
  };
}

export const normPath = (p: Horizon.Path): Path => ({ ...p, blocks: list(p.blocks).map(normBlock), sections: list(p.sections), locked: list(p.locked) });

export function normPart({ effects, ...p }: Horizon.Part): Part {
  const part: Part = { ...p, friends: list(p.friends) };
  if (effects?.length) part.effects = effects.map((e) => ({ ...e, params: Object.fromEntries(Object.entries(e.params ?? {}).map(([k, v]) => [k, v ?? 0])) }));
  return part;
}

export function normDoc(d: Horizon.Document): Doc {
  const paths = list(d.paths).map(normPath);
  if (!paths.length) paths.push(emptyPath("root"));
  return {
    ...d,
    horizon: list(d.horizon),
    parts: list(d.parts).map(normPart),
    paths,
    activeId: paths.some((p) => p.id === d.activeId) ? d.activeId : (paths[0] as Path).id,
    ghosts: list(d.ghosts),
    plots: list(d.plots),
    onPurpose: list(d.onPurpose),
    dares: list(d.dares),
    pathNames: Object.fromEntries(Object.entries(d.pathNames ?? {}).map(([k, v]) => [k, v ?? ""])),
    pin: d.pin ? { ...d.pin, parts: list(d.pin.parts) } : null,
  };
}

export function emptyPath(id: string): Path {
  return { id, parentId: "", atBar: 0, kind: "drawn", seed: 1, bars: 0, blocks: [], sections: [], locked: [], reason: "" };
}

export function emptyDoc(): Doc {
  return {
    version: 1,
    tempoBpm: 120,
    key: "",
    horizon: [],
    pin: null,
    parts: [],
    paths: [emptyPath("root")],
    activeId: "root",
    ghosts: [],
    plots: [],
    finish: "clean",
    onPurpose: [],
    dares: [],
    soundOff: false,
    lingered: false,
    askUsed: false,
    seed: 1,
    pathNames: {},
  };
}

export const activePath = (d: Doc): Path => d.paths.find((p) => p.id === d.activeId) ?? (d.paths[0] as Path);
export const gathering = (d: Doc): boolean => d.horizon.length === 0;
export const isLoop = (p: Part): boolean => p.bars > 0 && p.role !== "one-shot";

/** A path's song: what its ancestors play before it split off, then its own. */
export function blocksOf(d: Doc, id = d.activeId): Block[] {
  const walk = (pid: string, seen: Set<string>): Block[] => {
    const p = d.paths.find((x) => x.id === pid);
    if (!p) return [];
    seen.add(pid);
    const before = p.parentId && p.atBar > 0 && !seen.has(p.parentId) ? walk(p.parentId, seen).filter((b) => b.bar < p.atBar).map((b) => ({ ...b, bars: Math.min(b.bars, p.atBar - b.bar) })) : [];
    return [...before, ...p.blocks];
  };
  return walk(id, new Set());
}

/**
 * A forked path cut loose from its parent: it holds every stretch it plays, so
 * what was painted before the split can be taken hold of too.
 */
export function standAlone(d: Doc, id: string): Path {
  const p = d.paths.find((x) => x.id === id) as Path;
  if (!p.parentId) return p;
  const seen = new Set<string>();
  const blocks = blocksOf(d, id).map((b) => {
    const own = seen.has(b.id) ? { ...b, id: newId("b") } : b;
    seen.add(own.id);
    return own;
  });
  return { ...p, parentId: "", blocks };
}

/** The song's length in bars. */
export function songBars(d: Doc): number {
  const p = activePath(d);
  const end = blocksOf(d).reduce((m, b) => Math.max(m, b.bar + b.bars), 0);
  return Math.max(p.bars, end) || GATHER_BARS;
}

export function withPath(d: Doc, edit: (p: Path) => Path, id = d.activeId): Doc {
  return { ...d, paths: d.paths.map((p) => (p.id === id ? edit(p) : p)) };
}

export const setBlocks = (d: Doc, blocks: Block[]): Doc => withPath(d, (p) => ({ ...p, blocks, bars: Math.max(p.bars, blocks.reduce((m, b) => Math.max(m, b.bar + b.bars), 0)) }));

export function editBlock(d: Doc, id: string, edit: (b: Block) => Block): Doc {
  return withPath(d, (p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? edit(b) : b)) }));
}

export function newBlock(source: string, bar: number, bars: number, loop = true): Block {
  return {
    id: newId("b"),
    source,
    bar,
    bars,
    offset: 0,
    loop,
    loopBars: 0,
    gainDb: 0,
    gain: [],
    bloom: [],
    stage: NO_STAGE,
    speed: 0,
    reverse: false,
    shift: 0,
    fadeIn: 0,
    fadeOut: 0,
    moves: [],
    effects: [],
    onPurpose: [],
    section: "",
    lane: "",
    muted: false,
    seed: 1,
  };
}

/** A part rests when it is in the piece but none of its stretches sound. */
export function resting(d: Doc, partId: string): boolean {
  const own = activePath(d).blocks.filter((b) => b.source === partId);
  return own.length > 0 ? own.every((b) => b.muted) : gathering(d);
}

const lowEnd = (r: Role): boolean => r === "drums" || r === "bass";

/**
 * Brings a part in or sends it to rest. Gathering, there is one bass and one kit
 * at a time, so bringing a second in rests the first.
 */
export function setResting(d: Doc, partId: string, rest: boolean): Doc {
  const part = d.parts.find((p) => p.id === partId);
  if (!part) return d;
  let blocks = activePath(d).blocks.map((b) => (b.source === partId ? { ...b, muted: rest } : b));
  if (!rest && !blocks.some((b) => b.source === partId)) blocks = [...blocks, newBlock(partId, 0, gathering(d) ? GATHER_BARS : songBars(d), isLoop(part))];
  if (!rest && gathering(d) && lowEnd(part.role)) {
    const others = new Set(d.parts.filter((p) => p.id !== partId && p.role === part.role && !part.friends.includes(p.id)).map((p) => p.id));
    blocks = blocks.map((b) => (others.has(b.source) ? { ...b, muted: true } : b));
  }
  return setBlocks(d, blocks);
}

const DEFAULT_PIGMENT: Record<string, number> = { "lead-vocal": 4, "backing-vocal": 6, drums: 5, bass: 2, music: 1, instrumental: 1, "full-mix": 3, lead: 6, texture: 3, fx: 7, "one-shot": 7 };

/** A pigment is given once and kept: the role's own, else the next one free. */
export function pigmentFor(taken: number[], role: Role): number {
  const want = DEFAULT_PIGMENT[role] ?? 1;
  if (!taken.includes(want)) return want;
  for (const c of [0, 1, 3, 6, 7, 2, 4, 5]) if (!taken.includes(c)) return c;
  return want;
}

export function tempoFrom(parts: Part[], fallback: number): number {
  const loops = parts.filter((p) => isLoop(p) && p.grid.bpm > 0);
  const best = loops.find((p) => p.role === "drums" && p.grid.confirmed) ?? loops.find((p) => p.role === "drums") ?? loops.find((p) => p.grid.confirmed) ?? loops[0];
  return best ? Math.round(best.grid.bpm * 10) / 10 : fallback;
}

/**
 * A loop heard at half or double time would play at nearly twice its speed, so
 * every part's grid is read in the octave that stretches it least at the
 * piece's tempo. Bars counted inside the sound follow. Go: foldTempo.
 */
export function foldTempo(d: Doc): Doc {
  const by = new Map<string, number>();
  const parts = d.parts.map((p) => {
    let k = 1;
    if (p.bars > 0 && p.grid.bpm > 0 && d.tempoBpm > 0 && p.grid.steady !== false) {
      while (p.grid.bpm * k * Math.SQRT2 < d.tempoBpm) k *= 2;
      while (p.grid.bpm * k > d.tempoBpm * Math.SQRT2) k /= 2;
    }
    if (k === 1) return p;
    by.set(p.id, k);
    return { ...p, bars: p.bars * k, grid: { ...p.grid, bpm: p.grid.bpm * k } };
  });
  if (!by.size) return d;
  const paths = d.paths.map((path) => ({
    ...path,
    blocks: path.blocks.map((b) => {
      const k = by.get(b.source);
      return k ? { ...b, offset: b.offset * k, loopBars: b.loopBars * k } : b;
    }),
  }));
  return { ...d, parts, paths };
}

/**
 * Parts made together are friends: files of one folder, the same length at the
 * same tempo, named as stems or with their tempo. Go: befriend.
 */
export function befriendMade(parts: Part[]): Part[] {
  const key = (p: Part) => {
    const file = p.path.split(/[/\\]/).pop() ?? "";
    if (p.bars <= 0 || p.grid.bpm <= 0 || !/\d{2,3}(\.\d+)?[ _-]*bpm|(^|[ _.\-[(])(vocals?|drums|bass|other|instrumental)[\])]?\.\w+$/i.test(file)) return "";
    return `${p.path.slice(0, p.path.length - file.length)}|${p.grid.bpm.toFixed(1)}|${p.bars.toFixed(1)}`;
  };
  return parts.map((p) => {
    const k = key(p);
    const made = k ? parts.filter((q) => q.id !== p.id && key(q) === k && !p.friends.includes(q.id)).map((q) => q.id) : [];
    return made.length ? { ...p, friends: [...p.friends, ...made] } : p;
  });
}

/** New sounds arrive. Gathering, loops start playing at once (one kit, one bass). */
export function addParts(d: Doc, incoming: Array<Omit<Part, "id" | "color">>): Doc {
  const have = new Set(d.parts.map((p) => p.path));
  const fresh = incoming.filter((p) => !have.has(p.path));
  if (!fresh.length) return d;
  const taken = d.parts.map((p) => p.color);
  const parts = fresh.map((p) => {
    const color = pigmentFor(taken, p.role);
    taken.push(color);
    return { ...p, id: newId("p"), color };
  });
  const first = d.parts.length === 0;
  let next: Doc = { ...d, parts: befriendMade([...d.parts, ...parts]) };
  const mine = next.parts.slice(d.parts.length);
  if (first) {
    next = { ...next, tempoBpm: tempoFrom(parts, next.tempoBpm), key: parts.find((p) => p.key && p.role !== "drums")?.key ?? next.key };
  } else if (!next.key) {
    next.key = parts.find((p) => p.key && p.role !== "drums")?.key ?? "";
  }
  if (gathering(next)) {
    const blocks = [...activePath(next).blocks];
    const playing = new Set(blocks.filter((b) => !b.muted).map((b) => next.parts.find((p) => p.id === b.source)?.role));
    for (const p of mine) {
      if (!isLoop(p)) continue;
      const b = newBlock(p.id, 0, GATHER_BARS);
      b.muted = lowEnd(p.role) && playing.has(p.role) && !p.friends.length;
      // one that was rested before its friends arrived comes back
      if (p.friends.length) for (const o of blocks) if (p.friends.includes(o.source)) o.muted = false;
      if (!b.muted) playing.add(p.role);
      blocks.push(b);
    }
    next = setBlocks(next, blocks);
  }
  return foldTempo(next);
}

export function removePart(d: Doc, partId: string): Doc {
  return {
    ...d,
    parts: d.parts.filter((p) => p.id !== partId).map((p) => ({ ...p, friends: p.friends.filter((f) => f !== partId) })),
    paths: d.paths.map((p) => ({ ...p, blocks: p.blocks.filter((b) => b.source !== partId), locked: p.locked.filter((l) => l !== partId) })),
    pin: d.pin ? { ...d.pin, parts: d.pin.parts.filter((x) => x !== partId) } : null,
  };
}

export function editPart(d: Doc, id: string, patch: Partial<Part>): Doc {
  return { ...d, parts: d.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export const locked = (d: Doc, id: string): boolean => activePath(d).locked.includes(id);
export const blockLocked = (d: Doc, b: Block): boolean => locked(d, b.id) || locked(d, b.source);

export function toggleLock(d: Doc, id: string): Doc {
  return withPath(d, (p) => ({ ...p, locked: p.locked.includes(id) ? p.locked.filter((x) => x !== id) : [...p.locked, id] }));
}

export function friends(d: Doc, a: string, b: string): Doc {
  const on = d.parts.find((p) => p.id === a)?.friends.includes(b);
  const set = (list: string[], id: string) => (on ? list.filter((x) => x !== id) : [...list.filter((x) => x !== id), id]);
  return { ...d, parts: d.parts.map((p) => (p.id === a ? { ...p, friends: set(p.friends, b) } : p.id === b ? { ...p, friends: set(p.friends, a) } : p)) };
}

export const snap = (bar: number, half: boolean): number => (half ? Math.round(bar * 2) / 2 : Math.round(bar));

/** Moves a stretch; it can't start before the song. */
export const moveBlock = (d: Doc, id: string, bar: number): Doc => editBlock(d, id, (b) => ({ ...b, bar: Math.max(0, bar) }));

/** Drags one end of a stretch. The sound under the other end stays put. */
export function stretchBlock(d: Doc, id: string, edge: "start" | "end", to: number): Doc {
  return editBlock(d, id, (b) => {
    if (edge === "end") return { ...b, bars: Math.max(0.5, to - b.bar) };
    const end = b.bar + b.bars;
    const bar = Math.max(0, Math.min(to, end - 0.5));
    const offset = b.loop ? b.offset : Math.max(0, b.offset + (bar - b.bar));
    return { ...b, bar, bars: end - bar, offset };
  });
}

export function copyBlock(d: Doc, id: string, bar?: number): { doc: Doc; id: string } {
  const b = activePath(d).blocks.find((x) => x.id === id);
  if (!b) return { doc: d, id };
  const c: Block = { ...structuredClone(b), id: newId("b"), bar: Math.max(0, bar ?? b.bar + b.bars) };
  return { doc: setBlocks(d, [...activePath(d).blocks, c]), id: c.id };
}

export const removeBlock = (d: Doc, id: string): Doc => withPath(d, (p) => ({ ...p, blocks: p.blocks.filter((b) => b.id !== id), locked: p.locked.filter((l) => l !== id) }));

/** Reads a curve the way the renderer does: straight between, held outside. */
export function valueAt(c: CurvePoint[], at: number, none: number): number {
  if (!c.length) return none;
  const first = c[0] as CurvePoint;
  if (at <= first.at) return first.v;
  for (let i = 1; i < c.length; i++) {
    const z = c[i] as CurvePoint;
    if (at <= z.at) {
      const a = c[i - 1] as CurvePoint;
      return z.at <= a.at ? z.v : a.v + ((z.v - a.v) * (at - a.at)) / (z.at - a.at);
    }
  }
  return (c[c.length - 1] as CurvePoint).v;
}

/** Lays value v over [from, to] of a curve, keeping the shape either side. */
export function paintCurve(c: CurvePoint[], length: number, from: number, to: number, v: number, none: number): CurvePoint[] {
  const a = Math.max(0, Math.min(from, to));
  const z = Math.min(length, Math.max(from, to));
  if (z - a <= 0) return c;
  const base: CurvePoint[] = c.length ? c : [{ at: 0, v: none }, { at: length, v: none }];
  const eps = 0.125;
  const out = base.filter((p) => p.at < a - eps || p.at > z + eps);
  if (a > 0) out.push({ at: Math.max(0, a - eps), v: valueAt(base, a - eps, none) });
  out.push({ at: a, v }, { at: z, v });
  if (z < length) out.push({ at: Math.min(length, z + eps), v: valueAt(base, z + eps, none) });
  return out.sort((x, y) => x.at - y.at);
}

/** Draws the Bloom dial across a part, between two song bars. */
export function drawBloom(d: Doc, partId: string, from: number, to: number, dial: number): Doc {
  const part = d.parts.find((p) => p.id === partId);
  if (!part || part.leaveAs) return d;
  const v = Math.round(Math.max(0, Math.min(4, dial)) * 10) / 10;
  return withPath(d, (p) => ({
    ...p,
    blocks: p.blocks.map((b) => {
      if (b.source !== partId || Math.max(from, to) <= b.bar || Math.min(from, to) >= b.bar + b.bars) return b;
      return { ...b, stage: NO_STAGE, bloom: paintCurve(b.bloom, b.bars, from - b.bar, to - b.bar, v, DIAL_BLOOM) };
    }),
  }));
}

export const setStage = (d: Doc, blockId: string, stage: Stage): Doc => editBlock(d, blockId, (b) => ({ ...b, stage, bloom: stage === NO_STAGE ? [] : b.bloom }));

export function setLeaveAs(d: Doc, partId: string, leaveAs: boolean): Doc {
  return editPart(d, partId, { leaveAs });
}

/** Cuts a stretch in two at a bar, keeping curves where they were. */
export function splitBlock(d: Doc, id: string, at: number): Doc {
  const b = activePath(d).blocks.find((x) => x.id === id);
  if (!b || at <= b.bar + 0.25 || at >= b.bar + b.bars - 0.25) return d;
  const cut = at - b.bar;
  const side = (c: CurvePoint[], from: number, to: number) =>
    c.length ? [{ at: 0, v: valueAt(c, from, 0) }, ...c.filter((p) => p.at > from && p.at < to).map((p) => ({ at: p.at - from, v: p.v })), { at: to - from, v: valueAt(c, to, 0) }] : [];
  const moves = (from: number, to: number) => b.moves.filter((m) => m.at >= from && m.at < to).map((m) => ({ ...m, at: m.at - from }));
  const first: Block = { ...b, bars: cut, gain: side(b.gain, 0, cut), bloom: side(b.bloom, 0, cut), moves: moves(0, cut), effects: b.effects.filter((e) => e.at < cut), fadeOut: 0 };
  const second: Block = {
    ...structuredClone(b),
    id: newId("b"),
    bar: at,
    bars: b.bars - cut,
    offset: b.loop ? b.offset : b.offset + cut,
    gain: side(b.gain, cut, b.bars),
    bloom: side(b.bloom, cut, b.bars),
    moves: moves(cut, b.bars),
    effects: b.effects.filter((e) => e.at >= cut).map((e) => ({ ...e, at: e.at - cut })),
    fadeIn: 0,
  };
  return setBlocks(d, activePath(d).blocks.flatMap((x) => (x.id === id ? [first, second] : [x])));
}

export function addEffect(d: Doc, blockId: string, effect: string, at: number, bars: number, params: Record<string, number>, preset: string): { doc: Doc; id: string } {
  const id = newId("fx");
  return { id, doc: editBlock(d, blockId, (b) => ({ ...b, effects: [...b.effects, { id, effect, preset, at, bars, params, curves: {}, seed: 1 }] })) };
}

export function editEffect(d: Doc, blockId: string, effectId: string, patch: Partial<Effect>): Doc {
  return editBlock(d, blockId, (b) => ({ ...b, effects: b.effects.map((e) => (e.id === effectId ? { ...e, ...patch } : e)) }));
}

export const removeEffect = (d: Doc, blockId: string, effectId: string): Doc => editBlock(d, blockId, (b) => ({ ...b, effects: b.effects.filter((e) => e.id !== effectId) }));

/**
 * The path a new stroke will grow into. A path that already holds a grown song
 * is left as a trail and the new one takes its locks and locked stretches.
 */
export function branchForStroke(d: Doc): Doc {
  const old = activePath(d);
  if (gathering(d) || !old.blocks.length) return d;
  const id = newId("path");
  const keep = old.blocks.filter((b) => old.locked.includes(b.id) || old.locked.includes(b.source) || b.muted);
  const next: Path = { ...emptyPath(id), parentId: old.id, seed: old.seed, bars: old.bars, locked: [...old.locked], blocks: structuredClone(keep) };
  return { ...d, paths: [...d.paths, next], activeId: id };
}

export const sameMusic = (a: Doc, b: Doc): boolean =>
  a.parts === b.parts && a.paths === b.paths && a.activeId === b.activeId && a.tempoBpm === b.tempoBpm && a.key === b.key && a.finish === b.finish;

/**
 * The active path's song replaced by another one (a dare, a crossing): it goes
 * on a new path, so what was there stays as a trail.
 */
export function withSong(d: Doc, blocks: Block[], bars: number, kind: string, reason: string): Doc {
  const old = activePath(d);
  const next: Path = { ...old, id: newId("path"), parentId: "", atBar: 0, kind, bars, blocks, locked: [...old.locked], reason, sections: old.sections.filter((x) => x.bar < bars).map((x) => ({ ...x, bars: Math.min(x.bars, bars - x.bar) })) };
  return { ...d, paths: [...d.paths, next], activeId: next.id };
}

/** The song as it would be with these blocks, for hearing and painting. Never saved. */
export function trialDoc(d: Doc, blocks: Block[], bars: number): Doc {
  return withPath(d, (p) => ({ ...p, parentId: "", atBar: 0, blocks, bars }));
}

/** The loudest, fullest end of a path's own song: where forks split. */
export const songEnd = (d: Doc): number => (gathering(d) ? 0 : songBars(d));

/**
 * The plots after the land grows again. The grower's own are recomputed; the
 * ones that came from a Live set or a crossing are places somebody wants
 * filled, so they stay while the song still reaches them.
 */
export const regrown = (was: Horizon.Plot[], grown: Horizon.Plot[], bars: number): Horizon.Plot[] => [...was.filter((p) => /^(als|cross)-/.test(p.id) && (!bars || p.bar < bars)), ...grown];

/** Said once, when a piece's first land has come up. */
export function firstSong(bars: number, bpm: number): string {
  const sec = Math.round((bars * 240) / (bpm || 120));
  return `That's a song: ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} of it, where there was a loop.`;
}
