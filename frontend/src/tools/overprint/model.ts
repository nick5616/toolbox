/**
 * Overprint's document as the window works with it: no nulls, and the pure
 * sums behind the press bed and the register strips. Bars are the print's;
 * a song's own bars are counted in its own tempo (half and double time don't
 * stretch, they are counted twice as fast or slow: `factor`).
 */
import type { PressLaneKind, PressPrint } from "@/blocks/looks/press";
import { INKS, layoutFor } from "@/blocks/looks/press";
import type { Block, Break, Grid, Section } from "@bindings/core/arrange/models";
import type { Document, Fragment, Print as RawPrint, LaneMix, Shift, Sound, SongGroup, Track, TrackStudy, Twist } from "@bindings/modules/overprint/models";

export type { Block, Break, Grid, Section, Fragment, Sound, Track, Shift, LaneMix, Twist };
export type Group = Omit<SongGroup, "tracks" | "must"> & { tracks: Track[]; must: string[] };
export type Print = Omit<RawPrint, "blocks" | "sections" | "shifts" | "locked" | "parents" | "mix" | "twists"> & { mix: LaneMix[]; twists: Twist[]; blocks: Block[]; sections: Section[]; shifts: Shift[]; locked: string[]; parents: string[] };
export type Doc = Omit<Document, "groups" | "sounds" | "keepsakes" | "prints" | "handshakes" | "onPurpose"> & {
  groups: Group[];
  sounds: Sound[];
  keepsakes: Fragment[];
  prints: Print[];
  handshakes: NonNullable<Document["handshakes"]>;
  onPurpose: NonNullable<Document["onPurpose"]>;
};
export type Study = Omit<TrackStudy, "energy" | "sung"> & { energy: number[]; sung: number[][] };

export const INK_IDS = ["pink", "teal", "blue", "red", "sun", "green", "orange", "violet"] as const;
export const inkIndex = (ink: string): number => Math.max(0, (INK_IDS as readonly string[]).indexOf(ink));
export const inkHex = (ink: string): string => INKS[inkIndex(ink)]!.hex;
export const inkName = (ink: string): string => INKS[inkIndex(ink)]!.name;

export function normalize(d: Document): Doc {
  return {
    ...d,
    groups: (d.groups ?? []).map((g) => ({ ...g, must: g.must ?? [], tracks: g.tracks ?? [] })),
    sounds: d.sounds ?? [],
    keepsakes: d.keepsakes ?? [],
    prints: (d.prints ?? []).map((p) => ({ ...p, blocks: p.blocks ?? [], sections: p.sections ?? [], shifts: p.shifts ?? [], locked: p.locked ?? [], parents: p.parents ?? [], mix: p.mix ?? [], twists: p.twists ?? [] })),
    handshakes: d.handshakes ?? [],
    onPurpose: d.onPurpose ?? [],
  };
}

export const ROLES: { id: string; label: string }[] = [
  { id: "lead-vocal", label: "Lead vocal" },
  { id: "backing-vocal", label: "Backing vocal" },
  { id: "drums", label: "Drums" },
  { id: "bass", label: "Bass" },
  { id: "music", label: "Music" },
  { id: "lead", label: "Lead melody" },
  { id: "texture", label: "Texture" },
  { id: "instrumental", label: "Instrumental" },
  { id: "full-mix", label: "Full mix" },
  { id: "fx", label: "Effect" },
];
export const roleLabel = (role: string): string => ROLES.find((r) => r.id === role)?.label ?? role;

export const kindOf = (role: string): PressLaneKind => (role === "lead-vocal" || role === "backing-vocal" ? "vocals" : role === "drums" ? "drums" : role === "bass" ? "bass" : "music");

/** The power of two that counts a song in the print's tempo (warp.Factor). */
export function factor(songBpm: number, tempo: number): number {
  if (songBpm <= 0 || tempo <= 0) return 1;
  let f = 1;
  while (songBpm * f < tempo / Math.SQRT2 - 1e-9) f *= 2;
  while (songBpm * f > tempo * Math.SQRT2 + 1e-9) f /= 2;
  return f;
}

export interface Placed {
  group: Group;
  track: Track;
}

export function trackIndex(doc: Doc): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const group of doc.groups) for (const track of group.tracks) out.set(track.id, { group, track });
  return out;
}

/** The song's own bar (from its first downbeat) that block `b` is reading at print bar `t`. */
export function ownBarAt(b: Block, t: number, f: number, ownLength: number): number {
  const length = ownLength * f;
  let at = b.offset + (t - b.bar) * (b.speed || 1);
  if (b.loop) {
    const span = b.loopBars > 0 ? b.loopBars : length - b.offset;
    if (span > 0) at = b.offset + ((((at - b.offset) % span) + span) % span);
  }
  return at / f;
}

export const energyAt = (s: Study | undefined, ownBar: number): number => (s ? (s.energy[Math.floor(ownBar * 4)] ?? 0) : 0);

/** What the press draws: each song's lanes over the print's time. */
export function pressPrintOf(doc: Doc, print: Print, studies: ReadonlyMap<string, Study>): PressPrint {
  const tracks = trackIndex(doc);
  const quarters = Math.max(16, Math.ceil(print.bars * 4));
  const lanes = new Map<string, Map<PressLaneKind, Float32Array>>();
  for (const b of print.blocks) {
    const at = tracks.get(b.source);
    if (!at || b.muted) continue;
    let mine = lanes.get(at.group.id);
    if (!mine) lanes.set(at.group.id, (mine = new Map()));
    const kind = kindOf(at.track.role);
    let data = mine.get(kind);
    if (!data) mine.set(kind, (data = new Float32Array(quarters)));
    const s = studies.get(b.source);
    const f = factor(at.group.grid.bpm, print.bpm);
    for (let q = Math.max(0, Math.round(b.bar * 4)); q < Math.min(quarters, Math.round((b.bar + b.bars) * 4)); q++) {
      data[q] = Math.max(data[q]!, energyAt(s, ownBarAt(b, q / 4, f, s?.bars ?? 0)));
    }
  }
  const groups = doc.groups.filter((g) => lanes.has(g.id)).slice(0, 4);
  return {
    id: print.id,
    seed: Number(print.seed) || 1,
    ...layoutFor(Number(print.seed) || 1),
    groups: groups.map((g) => ({ id: g.id, name: g.name, ink: inkIndex(g.ink), lanes: [...lanes.get(g.id)!].map(([kind, energy]) => ({ kind, energy })) })),
    // a song whose grid nobody has confirmed prints out of register
    registration: groups.map((g, i): [number, number] => (g.grid.confirmed ? [0, 0] : [14 + i * 5, 6])),
  };
}

export interface Row {
  trackId: string;
  groupId: string;
  group: string;
  role: string;
  ink: string;
  muted: boolean;
  blocks: Block[];
}

const ROLE_ORDER = ["lead-vocal", "backing-vocal", "lead", "music", "bass", "drums", "instrumental", "full-mix", "texture", "fx"];

/** The press bed: one row per separation, grouped by song, the voice on top. */
export function rowsOf(doc: Doc, print: Print): Row[] {
  const out: Row[] = [];
  for (const g of doc.groups) {
    const hasStems = g.tracks.some((t) => t.role !== "full-mix");
    const tracks = [...g.tracks].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
    for (const t of tracks) {
      const blocks = print.blocks.filter((b) => b.source === t.id);
      // the whole mix of a split song only takes a row when something uses it
      if (t.role === "full-mix" && hasStems && !blocks.length) continue;
      out.push({ trackId: t.id, groupId: g.id, group: g.name, role: t.role, ink: g.ink, muted: blocks.length > 0 && blocks.every((b) => b.muted), blocks: blocks.sort((a, b) => a.bar - b.bar) });
    }
  }
  return out;
}

export const emptyBlock = (id: string, source: string, bar: number, bars: number, offset: number): Block => ({
  id,
  source,
  bar,
  bars,
  offset,
  loop: false,
  loopBars: 0,
  gainDb: 0,
  gain: [],
  bloom: [],
  stage: "" as Block["stage"],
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
  seed: 0,
});

/** Cuts [from, to) out of one separation's blocks (what a new stretch covers). */
export function clearSpan(blocks: Block[], source: string, from: number, to: number): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    const end = b.bar + b.bars;
    if (b.source !== source || end <= from + 1e-6 || b.bar >= to - 1e-6) {
      out.push(b);
      continue;
    }
    if (b.bar < from - 1e-6) out.push({ ...b, bars: from - b.bar });
    if (end > to + 1e-6) out.push({ ...b, id: `${b.id}+`, bar: to, bars: end - to, offset: b.offset + (to - b.bar) });
  }
  return out;
}

const grow = (print: Print, blocks: Block[]): Print => ({ ...print, blocks, bars: Math.max(print.bars, ...blocks.map((b) => Math.ceil(b.bar + b.bars))) });

/** Lays `ownBars` of a song, from its own bar `ownFrom`, on the bed at print bar `at`. */
export function lay(print: Print, placed: Placed, at: number, ownFrom: number, ownBars: number, id: string): Print {
  const f = factor(placed.group.grid.bpm, print.bpm);
  const bars = ownBars * f;
  const block = emptyBlock(id, placed.track.id, at, bars, ownFrom * f);
  return grow(print, [...clearSpan(print.blocks, placed.track.id, at, at + bars), block]);
}

/** Moves a block along its row, covering whatever it lands on. */
export function moveBlock(print: Print, id: string, to: number): Print {
  const b = print.blocks.find((x) => x.id === id);
  if (!b) return print;
  const bar = Math.max(0, to);
  const rest = print.blocks.filter((x) => x.id !== id);
  return grow(print, [...clearSpan(rest, b.source, bar, bar + b.bars), { ...b, bar }]);
}

export function resizeBlock(print: Print, id: string, bars: number): Print {
  const b = print.blocks.find((x) => x.id === id);
  if (!b) return print;
  const n = Math.max(1, bars);
  const rest = print.blocks.filter((x) => x.id !== id);
  return grow(print, [...clearSpan(rest, b.source, b.bar, b.bar + n), { ...b, bars: n }]);
}

export const removeBlock = (print: Print, id: string): Print => ({ ...print, blocks: print.blocks.filter((b) => b.id !== id) });

export const setMuted = (print: Print, trackId: string, muted: boolean): Print => ({ ...print, blocks: print.blocks.map((b) => (b.source === trackId ? { ...b, muted } : b)) });

export const sameBlocks = (a: Block[], b: Block[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export const MAX_KEEPSAKES = 3;

/** Keeps (or lets go of) a stretch as one of the three fragments. */
export function toggleKeepsake(doc: Doc, f: Fragment): Doc {
  const there = doc.keepsakes.findIndex((k) => k.track === f.track && Math.abs(k.bar - f.bar) < 0.5);
  if (there >= 0) return { ...doc, keepsakes: doc.keepsakes.filter((_, i) => i !== there) };
  return { ...doc, keepsakes: [...doc.keepsakes, f].slice(-MAX_KEEPSAKES) };
}

// ---------- registration ----------

/** Where bar `n` of a grid starts, in ms. */
export function barMs(g: Grid, n: number): number {
  const length = 240000 / (g.bpm || 120);
  const b = g.barsMs ?? [];
  if (g.steady || b.length < 2) return g.firstMs + n * length;
  if (n <= 0) return b[0]! + n * (b[1]! - b[0]!);
  if (n >= b.length - 1) return b[b.length - 1]! + (n - b.length + 1) * (b[b.length - 1]! - b[b.length - 2]!);
  const i = Math.floor(n);
  return b[i]! + (n - i) * (b[i + 1]! - b[i]!);
}

export function barAt(g: Grid, ms: number): number {
  const length = 240000 / (g.bpm || 120);
  const b = g.barsMs ?? [];
  if (g.steady || b.length < 2) return (ms - g.firstMs) / length;
  let i = 0;
  while (i < b.length - 2 && b[i + 1]! <= ms) i++;
  return i + (ms - b[i]!) / (b[i + 1]! - b[i]!);
}

export interface Beat {
  ms: number;
  down: boolean;
}

export function beatsBetween(g: Grid, from: number, to: number): Beat[] {
  const out: Beat[] = [];
  if (g.bpm <= 0) return out;
  for (let k = Math.ceil(barAt(g, from) * 4 - 1e-6); k < 100000; k++) {
    const ms = barMs(g, k / 4);
    if (ms > to) break;
    out.push({ ms, down: ((k % 4) + 4) % 4 === 0 });
  }
  return out;
}

/**
 * How far the grid sits from the song's hits in a stretch: the median of
 * (grid beat − nearest hit), ms. Null when nothing is near enough to say.
 */
export function gridError(hits: readonly { ms: number; strength: number }[], g: Grid, from: number, to: number): number | null {
  const beat = 60000 / (g.bpm || 120);
  const errs: number[] = [];
  for (const b of beatsBetween(g, from, to)) {
    let best: number | null = null;
    for (const h of hits) {
      if (h.strength < 0.2) continue;
      const d = b.ms - h.ms;
      if (Math.abs(d) < beat * 0.3 && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    }
    if (best !== null) errs.push(best);
  }
  if (errs.length < 2) return null;
  errs.sort((a, b) => a - b);
  return errs[Math.floor(errs.length / 2)]!;
}

/** A hand-edited grid is steady: a tempo and a first beat. */
export const steady = (g: Grid, bpm: number, firstMs: number): Grid => ({ ...g, bpm: Math.min(250, Math.max(40, bpm)), firstMs, steady: true, barsMs: null, problem: "", confirmed: false });

/** Puts beat `n` (counted from the first downbeat) at `ms`, keeping the first downbeat: the far strip's slide. */
export function stretchTo(g: Grid, beats: number, ms: number): Grid {
  if (beats < 1 || ms <= g.firstMs) return g;
  return steady(g, (60000 * beats) / (ms - g.firstMs), g.firstMs);
}

export const TAP_RESET_MS = 2200;

/** The tempo of a run of taps (null until there are three). */
export function tapTempo(taps: readonly number[]): number | null {
  if (taps.length < 3) return null;
  const run = taps.slice(-9);
  const bpm = (60000 * (run.length - 1)) / (run[run.length - 1]! - run[0]!);
  return Math.round(bpm * 10) / 10;
}

export const clock = (sec: number): string => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.floor(Math.max(0, sec) % 60)).padStart(2, "0")}`;

export const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;
