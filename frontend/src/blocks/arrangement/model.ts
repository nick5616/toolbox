/**
 * The blueprint's model: pure functions on arrange.Block. Positions and lengths
 * are bars of 4/4. Nothing here mutates its arguments.
 *
 * `readingAt` mirrors how core/arrange/render reads a block (without the moves
 * that reorder), so splitting and trimming can be checked against what is heard,
 * and the drawing can show the sound's real envelope.
 */
import type * as Arrange from "@bindings/core/arrange";

/** core/arrange Break (no service returns it yet, so the bindings lack it). */
export interface Break {
  promise: string;
  bar: number;
  blocks: string[] | null;
  message: string;
}
export type Block = Arrange.Block;
export type Source = Arrange.Source;
export type Score = Arrange.Score;
export type Move = Arrange.Move;
export type EffectUse = Arrange.EffectUse;
export type CurvePoint = Arrange.CurvePoint;

export type Snap = "bar" | "beat" | "off";
export const SNAPS: readonly Snap[] = ["bar", "beat", "off"];

/** The shortest block, a 64th of a bar. */
export const MIN_BARS = 1 / 64;
const EPS = 1e-7;

export const DIAL_BLOOM = 3;
export const STAGE_NAMES = ["seed", "sprout", "bud", "bloom", "overgrown"] as const;
export const OFF_DIAL = ["gone-to-seed", "pressed", "roots"] as const;
export const MOVE_NAMES: Record<string, string> = {
  "filter-build": "Filter build",
  stutter: "Stutter",
  chop: "Chop",
  "call-response": "Call and response",
  "echo-out": "Echo out",
  "reverse-tail": "Reverse tail",
  "drop-out": "Drop out",
  "tape-stop": "Tape stop",
  gate: "Gate",
  widen: "Widen",
  fog: "Fog",
  saved: "Saved move",
};
export const PROMISES: ReadonlyArray<[string, string]> = [
  ["time", "In time"],
  ["words", "Words stay whole"],
  ["low-end", "One low end"],
  ["clash", "No clashing notes"],
  ["stretch", "Natural stretching"],
  ["clean", "Clean audio"],
  ["loud", "Loud enough"],
];

/** Part order in lanes (arrange.Roles). */
export const PART_ORDER = ["lead-vocal", "backing-vocal", "drums", "bass", "music", "lead", "texture", "fx", "one-shot", "instrumental", "full-mix"];

export const speedOf = (b: Block): number => (b.speed > 0 ? b.speed : 1);
export const isOneShot = (src: Source | undefined): boolean => !!src && src.bars <= 0;
export const partOf = (b: Block, src: Source | undefined): string => b.lane || src?.lane || src?.role || "music";

export function isLocked(b: Block, locked: ReadonlySet<string>): boolean {
  return locked.has(b.id) || locked.has(b.source);
}

export function snapBar(v: number, snap: Snap): number {
  if (snap === "bar") return Math.round(v);
  if (snap === "beat") return Math.round(v * 4) / 4;
  return Math.round(v * 1e6) / 1e6;
}
export const snapStep = (snap: Snap): number => (snap === "bar" ? 1 : snap === "beat" ? 0.25 : 1 / 64);

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** a mod m in [0, m), with values a hair under m read as 0. */
function mod(a: number, m: number): number {
  const r = ((a % m) + m) % m;
  return m - r < 1e-6 ? 0 : r;
}

// ---------- reading ----------

/** The looped stretch of the source, in source bars (null: not looping, or a one-shot). */
export function loopOf(b: Block, src: Source | undefined): { from: number; len: number } | null {
  if (!b.loop || !src || src.bars <= 0) return null;
  let from = b.offset;
  let len = b.loopBars;
  if (len <= 0 || from + len > src.bars + 1e-9) len = src.bars - from;
  if (len <= 1e-9) {
    from = 0;
    len = src.bars;
  }
  return { from, len };
}

/** How often a looping one-shot strikes, in bars. */
export function oneShotEvery(b: Block, oneShotBars: number): number {
  if (b.loopBars > 0) return b.loopBars;
  const n = (oneShotBars - b.offset) / speedOf(b);
  return Math.max(1, Math.ceil((n > 0 ? n : b.bars) - 1e-9));
}

/** Bars of the block that sound before the source runs out. */
export function audibleBars(b: Block, src: Source | undefined, oneShotBars = 0): number {
  if (!src || b.loop) return b.bars;
  if (src.bars <= 0) {
    const n = (oneShotBars - b.offset) / speedOf(b);
    return n > 0 ? n : b.bars;
  }
  return clamp((src.bars - b.offset) / speedOf(b), 0, b.bars);
}

/**
 * Where the source is read `x` bars into the block: source bars from its first
 * downbeat (score bars for a one-shot). null = silent there.
 */
export function readingAt(b: Block, src: Source | undefined, x: number, oneShotBars = 0): number | null {
  if (!src || x < -EPS) return null;
  const s = speedOf(b);
  if (src.bars <= 0) {
    const len = oneShotBars > 0 ? oneShotBars - b.offset : b.bars * s;
    const n = len / s;
    const at = b.loop && oneShotBars > 0 ? mod(x, oneShotEvery(b, oneShotBars)) : x;
    if (at >= n - 1e-9) return null;
    return b.offset + (b.reverse ? n * s - at * s : at * s);
  }
  const loop = loopOf(b, src);
  if (loop) {
    const phase = mod(x * s, loop.len);
    return b.reverse ? loop.from + loop.len - phase : loop.from + phase;
  }
  const n = audibleBars(b, src);
  if (x >= n - 1e-9) return null;
  return b.reverse ? b.offset + (n - x) * s : b.offset + x * s;
}

// ---------- curves ----------

/** A curve read at `at`: linear between points, held outside them. */
export function valueAt(c: readonly CurvePoint[] | null | undefined, at: number, none: number): number {
  if (!c?.length) return none;
  const first = c[0]!;
  if (at <= first.at) return first.v;
  for (let i = 1; i < c.length; i++) {
    const z = c[i]!;
    if (at <= z.at) {
      const a = c[i - 1]!;
      return z.at <= a.at ? z.v : a.v + ((z.v - a.v) * (at - a.at)) / (z.at - a.at);
    }
  }
  return c[c.length - 1]!.v;
}

/** The curve divided at `d` (the second half starts at 0). Both read exactly as before. */
export function cutCurve(c: readonly CurvePoint[] | null | undefined, d: number): [CurvePoint[], CurvePoint[]] {
  if (!c?.length) return [[], []];
  const v = valueAt(c, d, 0);
  return [
    [...c.filter((p) => p.at < d - EPS), { at: d, v }],
    [{ at: 0, v }, ...c.filter((p) => p.at > d + EPS).map((p) => ({ at: p.at - d, v: p.v }))],
  ];
}

const shiftCurve = (c: readonly CurvePoint[] | null | undefined, d: number): CurvePoint[] => (c ?? []).map((p) => ({ at: p.at - d, v: p.v }));

/** Adds a point (or moves the one already there). */
export function addPoint(c: readonly CurvePoint[] | null | undefined, at: number, v: number): CurvePoint[] {
  const out = (c ?? []).filter((p) => Math.abs(p.at - at) > 1e-4);
  out.push({ at, v });
  return out.sort((a, b) => a.at - b.at);
}
/** Moves point `i`, keeping it between its neighbours. */
export function movePoint(c: readonly CurvePoint[] | null | undefined, i: number, at: number, v: number, bars: number): CurvePoint[] {
  const out = (c ?? []).slice();
  if (!out[i]) return out;
  const lo = i > 0 ? out[i - 1]!.at : 0;
  const hi = i < out.length - 1 ? out[i + 1]!.at : bars;
  out[i] = { at: clamp(at, lo, Math.max(lo, hi)), v };
  return out;
}
export function removePoint(c: readonly CurvePoint[] | null | undefined, i: number): CurvePoint[] {
  return (c ?? []).filter((_, k) => k !== i);
}

export const GAIN_MIN = -36;
export const GAIN_MAX = 12;

/** The block's level `x` bars in, linear: gain, drawn curve and fades (equal power). */
export function levelAt(b: Block, x: number): number {
  const db = b.gainDb + valueAt(b.gain, x, 0);
  let g = db <= -90 ? 0 : Math.pow(10, db / 20);
  if (b.fadeIn > 0 && x < b.fadeIn) g *= Math.sin(Math.max(0, x / b.fadeIn) * (Math.PI / 2));
  const rem = b.bars - x;
  if (b.fadeOut > 0 && rem < b.fadeOut) g *= Math.sin(Math.max(0, rem / b.fadeOut) * (Math.PI / 2));
  return g;
}

const fadeDb = (share: number): number => Math.max(-60, 20 * Math.log10(Math.sin(clamp(share, 0, 1) * (Math.PI / 2)) || 1e-9));

/** `curve` plus another shape given by samples over [from, to] (0 dB outside). */
function addShape(curve: readonly CurvePoint[] | null | undefined, from: number, to: number, shape: (x: number) => number): CurvePoint[] {
  const xs = new Set<number>((curve ?? []).map((p) => p.at));
  for (let i = 0; i <= 16; i++) xs.add(from + ((to - from) * i) / 16);
  return [...xs]
    .sort((a, b) => a - b)
    .map((at) => ({ at, v: valueAt(curve, at, 0) + (at >= from - EPS && at <= to + EPS ? shape(at) : 0) }));
}

// ---------- ids ----------

/** An id not in `taken`, made from `base`. Adds it to `taken`. */
export function freshId(base: string, taken: Set<string>): string {
  const root = base.replace(/~\d+$/, "");
  for (let n = 2; ; n++) {
    const id = `${root}~${n}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}
export const idsOf = (blocks: readonly Block[]): Set<string> => new Set(blocks.map((b) => b.id));

// ---------- moving and trimming ----------

/** How far the selection may move: nothing starts before bar 0. */
export function clampDelta(blocks: readonly Block[], ids: ReadonlySet<string>, delta: number): number {
  let low = Infinity;
  for (const b of blocks) if (ids.has(b.id)) low = Math.min(low, b.bar);
  return low === Infinity ? 0 : Math.max(delta, -low);
}

export function moveBlocks(blocks: readonly Block[], ids: ReadonlySet<string>, delta: number): Block[] {
  const d = clampDelta(blocks, ids, delta);
  return blocks.map((b) => (ids.has(b.id) && d !== 0 ? { ...b, bar: b.bar + d } : b));
}

/** A delta that lands the anchor block's start on the grid. */
export function snapDelta(anchor: number, delta: number, snap: Snap): number {
  return snap === "off" ? snapBar(delta, snap) : snapBar(anchor + delta, snap) - anchor;
}

/** Keeps moves inside [from, to) of the block, re-based to start at `from`. */
function clipMoves(moves: Move[] | null, from: number, to: number, bars: number): Move[] {
  const out: Move[] = [];
  for (const m of moves ?? []) {
    const a = clamp(m.at, 0, bars);
    const z = m.bars > 0 ? Math.min(bars, a + m.bars) : bars;
    const lo = Math.max(a, from);
    const hi = Math.min(z, to);
    // (the block may have grown: keep everything that starts inside it)
    if (hi - lo <= EPS && a >= Math.min(bars, to) - EPS) continue;
    if (z <= from + EPS) continue;
    out.push({ ...m, at: lo - from, bars: m.bars > 0 ? Math.max(MIN_BARS, hi - lo) : 0 });
  }
  return out;
}

/** Moves the left edge to `newBar`; the right edge stays. Looping blocks restart at the new edge. */
export function trimStart(b: Block, src: Source | undefined, newBar: number, oneShotBars = 0): Block {
  const s = speedOf(b);
  const n = audibleBars(b, src, oneShotBars);
  const looping = b.loop;
  let d = newBar - b.bar;
  d = Math.max(d, -b.bar);
  if (!looping && src) {
    if (src.bars > 0 && b.reverse) d = Math.max(d, n - (src.bars - b.offset) / s);
    else d = Math.max(d, -b.offset / s);
  }
  const reversed = !looping && b.reverse && !!src && src.bars > 0;
  const length = reversed ? n : b.bars;
  d = Math.min(d, length - MIN_BARS);
  if (Math.abs(d) < EPS) return b;
  const bars = length - d;
  return {
    ...b,
    bar: b.bar + d,
    bars,
    offset: looping || reversed || !src ? b.offset : Math.max(0, b.offset + d * s),
    gain: shiftCurve(b.gain, d),
    bloom: shiftCurve(b.bloom, d),
    fadeIn: Math.min(b.fadeIn, bars),
    fadeOut: Math.min(b.fadeOut, bars),
    moves: clipMoves(b.moves, d, b.bars, b.bars),
    effects: (b.effects ?? []).flatMap((e) => {
      const end = e.bars > 0 ? e.at + e.bars : b.bars;
      if (end <= d + EPS) return [];
      const at = Math.max(0, e.at - d);
      return [{ ...e, at, bars: e.bars > 0 ? end - d - at : 0 }];
    }),
  };
}

/** Moves the right edge to `newEnd`; the left edge stays. */
export function trimEnd(b: Block, src: Source | undefined, newEnd: number, oneShotBars = 0): Block {
  const s = speedOf(b);
  let bars = Math.max(MIN_BARS, newEnd - b.bar);
  let offset = b.offset;
  if (!b.loop && src && src.bars > 0) {
    if (b.reverse) {
      const n = audibleBars(b, src, oneShotBars);
      bars = Math.min(bars, n + b.offset / s);
      offset = Math.max(0, b.offset + (n - bars) * s);
    } else {
      bars = Math.min(bars, Math.max(MIN_BARS, (src.bars - b.offset) / s));
    }
  }
  if (Math.abs(bars - b.bars) < EPS && offset === b.offset) return b;
  return { ...b, bars, offset, fadeIn: Math.min(b.fadeIn, bars), fadeOut: Math.min(b.fadeOut, bars) };
}

/** Slides the sound under a block that stays put; positive = the sound moves right. */
export function slip(b: Block, src: Source | undefined, delta: number): Block {
  if (!src) return b;
  const moved = b.offset + (b.reverse ? delta : -delta) * speedOf(b);
  if (src.bars <= 0) return { ...b, offset: Math.max(0, moved) };
  const loop = loopOf(b, src);
  if (loop) {
    const offset = clamp(moved, 0, Math.max(0, src.bars - loop.len));
    return offset === b.offset ? b : { ...b, offset, loopBars: loop.len };
  }
  const offset = clamp(moved, 0, Math.max(0, src.bars - MIN_BARS));
  return offset === b.offset ? b : { ...b, offset };
}

/** Turns looping on or off, or sets its length (source bars; 0 = to the end of the sound). */
export function setLoop(b: Block, src: Source | undefined, loop: boolean, loopBars = b.loopBars): Block {
  if (!src) return { ...b, loop, loopBars };
  if (!loop) {
    const next = { ...b, loop: false, loopBars: 0 };
    if (src.bars > 0) next.bars = Math.max(MIN_BARS, Math.min(b.bars, (src.bars - b.offset) / speedOf(b)));
    return next;
  }
  const len = src.bars > 0 ? clamp(loopBars, 0, Math.max(0, src.bars - b.offset)) : Math.max(0, loopBars);
  return { ...b, loop: true, loopBars: len };
}

export function setSpeed(b: Block, src: Source | undefined, speed: number, oneShotBars = 0): Block {
  const next = { ...b, speed };
  if (!b.loop && src && src.bars > 0) {
    // Keep the same stretch of sound: half speed makes the block twice as long.
    const sound = audibleBars(b, src, oneShotBars) * speedOf(b);
    next.bars = Math.max(MIN_BARS, sound / speed);
  }
  return next;
}

// ---------- splitting ----------

export type SplitResult = { parts: Block[] } | { reason: string };

interface Halves {
  left: Move[];
  right: Move[];
}

function cutMoves(b: Block, d: number, taken: Set<string>): Halves | { reason: string } {
  const out: Halves = { left: [], right: [] };
  for (const m of b.moves ?? []) {
    const from = clamp(m.at, 0, b.bars);
    const to = m.bars > 0 ? Math.min(b.bars, from + m.bars) : b.bars;
    if (m.kind === "reverse-tail") {
      // A swell is tied to the moment it arrives at.
      if (from < d - EPS) out.left.push(m);
      else out.right.push({ ...m, at: m.at - d });
      continue;
    }
    if (to <= d + EPS) {
      out.left.push(m);
      continue;
    }
    if (from >= d - EPS) {
      out.right.push({ ...m, at: from - d });
      continue;
    }
    const name = MOVE_NAMES[m.kind] ?? m.kind;
    const refuse = { reason: `That would cut the ${name} in two. Split at its start or end, or remove it first.` };
    const left: Move = { ...m, at: from, bars: m.bars > 0 ? d - from : 0 };
    const right: Move = { ...m, id: freshId(m.id, taken), at: 0, bars: m.bars > 0 ? to - d : 0 };
    const params = m.params ?? {};
    switch (m.kind) {
      case "drop-out":
      case "widen":
        break;
      case "filter-build": {
        const a = params.from ?? 0.05;
        const amount = m.amount === 0 ? 1 : clamp(m.amount, 0, 1);
        const z = a + ((params.to ?? 0.5) - a) * amount;
        const mid = a + ((z - a) * (d - from)) / (to - from);
        left.params = { ...params, from: a, to: mid };
        right.params = { ...params, from: mid, to: z };
        left.amount = right.amount = 1;
        break;
      }
      case "gate": {
        const div = Math.max(1, params.div ?? 8);
        if (mod((d - from) * div, 1) > 1e-5) return refuse;
        break;
      }
      case "call-response": {
        const bars = d - from;
        if (mod(bars, 1) > 1e-5) return refuse;
        right.params = { ...params, phase: (Math.round((params.phase ?? 0) + bars) % 2) };
        break;
      }
      case "echo-out":
        if (d > to - 0.25 + EPS) return refuse;
        out.right.push({ ...right, id: m.id });
        continue;
      default:
        return refuse;
    }
    out.left.push(left);
    out.right.push(right);
  }
  return out;
}

function cutEffects(b: Block, d: number, taken: Set<string>): [EffectUse[], EffectUse[]] {
  const left: EffectUse[] = [];
  const right: EffectUse[] = [];
  for (const e of b.effects ?? []) {
    const from = Math.max(0, e.at);
    const to = e.bars > 0 ? Math.min(b.bars, from + e.bars) : b.bars;
    if (to <= d + EPS) left.push(e);
    else if (from >= d - EPS) right.push({ ...e, at: from - d });
    else {
      const a: Record<string, CurvePoint[]> = {};
      const z: Record<string, CurvePoint[]> = {};
      for (const [k, c] of Object.entries(e.curves ?? {})) [a[k], z[k]] = cutCurve(c, d - from);
      left.push({ ...e, bars: d - from, curves: a });
      right.push({ ...e, id: freshId(e.id, taken), at: 0, bars: e.bars > 0 ? to - d : 0, curves: z });
    }
  }
  return [left, right];
}

/**
 * Cuts a block at `atBar` so that it sounds the same: what is read, its level
 * and Bloom curves and its fades are divided exactly. A loop cut mid-pass gives
 * three blocks (the rest of that pass, then the loop again).
 */
export function splitBlock(b: Block, src: Source | undefined, atBar: number, taken: Set<string>, oneShotBars = 0): SplitResult {
  const d = atBar - b.bar;
  if (d < MIN_BARS - EPS || d > b.bars - MIN_BARS + EPS) return { reason: "There is nothing to split there." };
  const s = speedOf(b);
  if (src && src.bars <= 0) {
    if (!b.loop || oneShotBars <= 0) return { reason: "A one-shot plays whole; it can't be split." };
    if (mod(d, oneShotEvery(b, oneShotBars)) > 1e-5) return { reason: "Split a repeating one-shot between its hits." };
  }
  const moves = cutMoves(b, d, taken);
  if ("reason" in moves) return moves;
  const [fxLeft, fxRight] = cutEffects(b, d, taken);

  // A cut inside a fade turns that side's share of the fade into the level line.
  let gain: CurvePoint[] = b.gain ?? [];
  const inFade = b.fadeIn > d + EPS;
  const outStart = b.bars - b.fadeOut;
  const inOut = b.fadeOut > 0 && outStart < d - EPS;
  const gainLeftSrc = inOut ? addShape(gain, Math.max(0, outStart), d, (x) => fadeDb((b.bars - x) / b.fadeOut)) : gain;
  let gainRightSrc = inFade ? addShape(gain, d, b.fadeIn, (x) => fadeDb(x / b.fadeIn)) : gain;
  // A reversed block whose sound ran out can't keep its silent end (see below),
  // so its fade out, which hangs from that end, goes into the line too.
  const sounding = src && src.bars > 0 && !b.loop && b.reverse ? audibleBars(b, src) : b.bars;
  const rehang = b.fadeOut > 0 && sounding < b.bars - EPS && sounding > d + EPS;
  if (rehang) gainRightSrc = addShape(gainRightSrc, Math.max(d, outStart), sounding, (x) => fadeDb((b.bars - x) / b.fadeOut));
  const [gl] = cutCurve(gainLeftSrc, d);
  const [, gr] = cutCurve(gainRightSrc, d);
  const [bl, br] = cutCurve(b.bloom, d);

  const left: Block = {
    ...b,
    bars: d,
    gain: gl,
    bloom: bl,
    // A fade may be longer than the piece it is on: the piece is then partway up it.
    fadeIn: b.fadeIn,
    fadeOut: 0,
    moves: moves.left,
    effects: fxLeft,
  };
  const right: Block = {
    ...b,
    id: freshId(b.id, taken),
    bar: b.bar + d,
    bars: b.bars - d,
    gain: gr,
    bloom: br,
    fadeIn: 0,
    fadeOut: rehang ? 0 : b.fadeOut,
    moves: moves.right,
    effects: fxRight,
  };

  if (!src || (src.bars <= 0 && b.loop)) return { parts: [left, right] };
  const loop = loopOf(b, src);
  if (!loop) {
    const n = audibleBars(b, src, oneShotBars);
    if (b.reverse) {
      left.offset = b.offset + Math.max(0, n - d) * s;
      // The sound ran out before the block did: what is left of it, or none.
      if (n < b.bars - EPS) {
        if (d < n - EPS) right.bars = n - d;
        else right.offset = src.bars;
      }
    } else {
      right.offset = b.offset + d * s;
    }
    return { parts: [left, right] };
  }
  const phase = mod(d * s, loop.len);
  if (phase <= 1e-6) return { parts: [left, right] };
  // The rest of the pass the cut fell in, played once.
  const rest = (loop.len - phase) / s;
  const head: Block = {
    ...right,
    loop: false,
    loopBars: 0,
    offset: b.reverse ? loop.from : loop.from + phase,
  };
  if (right.bars <= rest + EPS) {
    if (b.reverse) head.offset = loop.from + loop.len - phase - right.bars * s;
    return { parts: [left, head] };
  }
  head.bars = rest;
  const again = splitBlock({ ...right, loop: false }, undefined, right.bar + rest, taken);
  if ("reason" in again) return again;
  const [h, t] = again.parts as [Block, Block];
  return {
    parts: [
      left,
      { ...head, gain: h.gain, bloom: h.bloom, fadeIn: h.fadeIn, fadeOut: h.fadeOut, moves: h.moves, effects: h.effects },
      { ...t, loop: true, loopBars: b.loopBars, offset: b.offset, id: t.id },
    ],
  };
}

export interface EditOutcome {
  blocks: Block[];
  /** The ids to select afterwards. */
  selection: string[];
  /** Why something was left alone. */
  reason: string | null;
}

/** Splits every block of `ids` (or, when empty, every unlocked one) that `atBar` falls inside. */
export function splitAt(
  blocks: readonly Block[],
  ids: ReadonlySet<string>,
  atBar: number,
  sources: ReadonlyMap<string, Source>,
  locked: ReadonlySet<string>,
  oneShotBars: (source: string) => number = () => 0,
): EditOutcome {
  const taken = idsOf(blocks);
  const out: Block[] = [];
  const selection: string[] = [];
  let reason: string | null = null;
  let cut = false;
  for (const b of blocks) {
    const inside = atBar > b.bar + EPS && atBar < b.bar + b.bars - EPS;
    if (!inside || (ids.size && !ids.has(b.id)) || isLocked(b, locked)) {
      out.push(b);
      if (ids.has(b.id)) selection.push(b.id);
      continue;
    }
    const r = splitBlock(b, sources.get(b.source), atBar, taken, oneShotBars(b.source));
    if ("reason" in r) {
      reason = r.reason;
      out.push(b);
      selection.push(b.id);
      continue;
    }
    cut = true;
    out.push(...r.parts);
    selection.push(r.parts[1]!.id);
  }
  if (!cut && !reason) reason = "The split line crosses no block.";
  return { blocks: cut ? out : [...blocks], selection, reason };
}

// ---------- copying ----------

export interface Clipboard {
  blocks: Block[];
  origin: number;
}

export function copyBlocks(blocks: readonly Block[], ids: ReadonlySet<string>): Clipboard | null {
  const picked = blocks.filter((b) => ids.has(b.id));
  if (!picked.length) return null;
  return { blocks: picked, origin: Math.min(...picked.map((b) => b.bar)) };
}

export function pasteBlocks(blocks: readonly Block[], clip: Clipboard, atBar: number): EditOutcome {
  const taken = idsOf(blocks);
  const at = Math.max(0, atBar);
  const added = clip.blocks.map((b) => ({ ...b, id: taken.has(b.id) ? freshId(b.id, taken) : (taken.add(b.id), b.id), bar: at + (b.bar - clip.origin) }));
  return { blocks: [...blocks, ...added], selection: added.map((b) => b.id), reason: null };
}

/** Copies the selection right after itself (on the next whole beat). */
export function duplicateBlocks(blocks: readonly Block[], ids: ReadonlySet<string>): EditOutcome {
  const clip = copyBlocks(blocks, ids);
  if (!clip) return { blocks: [...blocks], selection: [], reason: null };
  const end = Math.max(...clip.blocks.map((b) => b.bar + b.bars));
  const span = Math.ceil((end - clip.origin) * 4 - 1e-6) / 4;
  return pasteBlocks(blocks, clip, clip.origin + span);
}

export function deleteBlocks(blocks: readonly Block[], ids: ReadonlySet<string>, locked: ReadonlySet<string>): Block[] {
  return blocks.filter((b) => !ids.has(b.id) || isLocked(b, locked));
}

/** Applies `fn` to the selected, unlocked blocks. */
export function mapSelected(blocks: readonly Block[], ids: ReadonlySet<string>, locked: ReadonlySet<string>, fn: (b: Block) => Block): Block[] {
  return blocks.map((b) => (ids.has(b.id) && !isLocked(b, locked) ? fn(b) : b));
}

export const toggleOnPurpose = (b: Block, promise: string, on: boolean): Block => {
  const set = new Set<string>(b.onPurpose ?? []);
  if (on) set.add(promise);
  else set.delete(promise);
  return { ...b, onPurpose: [...set] as Block["onPurpose"] };
};

export function newMove(b: Block, kind: string, taken: Set<string>): Move {
  const bars = kind === "echo-out" || kind === "tape-stop" ? Math.min(1, b.bars) : kind === "reverse-tail" ? Math.min(0.5, b.bars) : 0;
  return {
    id: freshId(`${b.id}:${kind}`, taken),
    kind: kind as Move["kind"],
    at: kind === "echo-out" || kind === "tape-stop" ? b.bars - bars : 0,
    bars,
    amount: 0.7,
    params: kind === "stutter" || kind === "gate" || kind === "chop" ? { div: 8 } : {},
    ref: "",
    seed: 1,
  };
}
