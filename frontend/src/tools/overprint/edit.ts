/**
 * Editing a print by hand, pure: split, trim, slip, move, copy, cut into lines,
 * tighten and snap. A block's `bar`/`bars` are print bars; `offset` is source
 * bars counted at the print's tempo, so one print bar reads `speed` of them.
 */
import type { Block, Print, Study } from "./model";

export const EPS = 1e-6;
/** The shortest block: a sixteenth. */
export const MIN = 1 / 16;

export type Uid = () => string;
export const uidFor = (print: Print): Uid => {
  const stem = `${print.id}-h${Date.now().toString(36)}`;
  let n = 0;
  return () => `${stem}${(n++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
};
/** How long a source is, in print-tempo bars (for loops that run to its end). */
export type LengthOf = (source: string) => number;

export type Snap = "bar" | "beat" | "half" | "quarter" | "words" | "off";
export const SNAPS: { id: Snap; label: string; step: number }[] = [
  { id: "bar", label: "Bar", step: 1 },
  { id: "beat", label: "Beat", step: 1 / 4 },
  { id: "half", label: "½ beat", step: 1 / 8 },
  { id: "quarter", label: "¼ beat", step: 1 / 16 },
  { id: "words", label: "Words on beat", step: 1 / 4 },
  { id: "off", label: "Off", step: 0 },
];
export const stepOf = (snap: Snap): number => SNAPS.find((x) => x.id === snap)!.step;

/** `v` on the grid. `lead` is what has to land there (a first word), measured from `v`. */
export function snapBar(v: number, snap: Snap, lead = 0): number {
  const step = stepOf(snap);
  if (!step) return v;
  const l = snap === "words" ? lead : 0;
  return Math.round((v + l) / step) * step - l;
}

const speedOf = (b: Block): number => b.speed || 1;
const end = (b: Block): number => b.bar + b.bars;

/** A looped block as the passes it plays, so that any part of it can be cut. */
export function unroll(b: Block, uid: Uid, lengthOf?: LengthOf): Block[] {
  if (!b.loop) return [b];
  const span = b.loopBars > 0 ? b.loopBars : (lengthOf?.(b.source) ?? 0) - b.offset;
  if (span <= MIN) return [b];
  const pass = span / speedOf(b);
  const out: Block[] = [];
  for (let at = 0, i = 0; at < b.bars - EPS; at += pass, i++) {
    const n = Math.min(pass, b.bars - at);
    out.push({ ...window(b, at, n), id: i ? uid() : b.id, loop: false, loopBars: 0, offset: b.offset });
  }
  return out;
}

/** The part of a block from `from` bars into it, `n` long: curves, moves and fades follow. */
function window(b: Block, from: number, n: number): Block {
  const whole = b.bars;
  const curve = (c: Block["gain"]) => (c ?? []).map((p) => ({ ...p, at: p.at - from }));
  const moves = (b.moves ?? []).filter((m) => m.at < from + n - EPS && m.at + Math.max(m.bars, MIN) > from + EPS).map((m) => {
    const at = Math.max(0, m.at - from);
    return { ...m, at, bars: m.bars > 0 ? Math.min(m.at + m.bars - from, n) - at : m.bars };
  });
  const offset = b.reverse ? b.offset + (whole - from - n) * speedOf(b) : b.offset + from * speedOf(b);
  return {
    ...b,
    bar: b.bar + from,
    bars: n,
    offset,
    gain: curve(b.gain),
    bloom: curve(b.bloom),
    moves,
    fadeIn: from > EPS ? 0 : Math.min(b.fadeIn, n),
    fadeOut: from + n < whole - EPS ? 0 : Math.min(b.fadeOut, n),
  };
}

/** What is left of a block between print bars `from` and `to`. Trimming only the end keeps a loop a loop. */
export function slice(b: Block, from: number, to: number, uid: Uid, lengthOf?: LengthOf): Block[] {
  const a = Math.max(from, b.bar);
  const z = Math.min(to, end(b));
  if (z - a < EPS) return [];
  if (a <= b.bar + EPS) return [z >= end(b) - EPS ? b : { ...window(b, 0, z - b.bar), ...(b.loop ? { offset: b.offset } : {}) }];
  return unroll(b, uid, lengthOf).flatMap((p) => {
    const pa = Math.max(a, p.bar);
    const pz = Math.min(z, end(p));
    return pz - pa < EPS ? [] : [window(p, pa - p.bar, pz - pa)];
  });
}

/** Cuts [from, to) out of one separation's blocks (what a new stretch covers). */
export function clearSpan(blocks: Block[], source: string, from: number, to: number, uid?: Uid, lengthOf?: LengthOf): Block[] {
  let n = 0;
  const next: Uid = uid ?? (() => `${source}-cut${Math.round(to * 16)}-${n++}`);
  return blocks.flatMap((b) => {
    if (b.source !== source || end(b) <= from + EPS || b.bar >= to - EPS) return [b];
    const left = from > b.bar + EPS ? slice(b, b.bar, from, next, lengthOf) : [];
    const right = end(b) > to + EPS ? slice(b, to, end(b), next, lengthOf) : [];
    // a block cut in two can't keep one name for both halves
    return [...left, ...right.map((r) => (left.some((l) => l.id === r.id) ? { ...r, id: next() } : r))];
  });
}

const sectionAt = (print: Print, bar: number): string => print.sections.find((s) => bar >= s.bar - EPS && bar < s.bar + s.bars - EPS)?.id ?? "";
const grown = (print: Print, blocks: Block[]): Print => ({ ...print, blocks, bars: Math.max(print.bars, ...blocks.map((b) => Math.ceil(end(b) - EPS))) });

/** Lays blocks down, covering whatever they land on. Later ones cover earlier ones. */
export function place(print: Print, under: Block[], add: Block[], uid: Uid, lengthOf?: LengthOf): Print {
  let blocks = under;
  for (const b of add) blocks = clearSpan(blocks, b.source, b.bar, end(b), uid, lengthOf);
  let mine: Block[] = [];
  for (const b of [...add].sort((a, z) => a.bar - z.bar)) mine = [...clearSpan(mine, b.source, b.bar, end(b), uid, lengthOf), b];
  return grown(print, [...blocks, ...mine]);
}

/** Splits every named block that runs across `at`. Both halves play on as before. */
export function splitAt(print: Print, ids: readonly string[], at: number, uid: Uid, lengthOf?: LengthOf): Print {
  let cut = false;
  const blocks = print.blocks.flatMap((b) => {
    if (!ids.includes(b.id) || at <= b.bar + MIN / 2 || at >= end(b) - MIN / 2) return [b];
    cut = true;
    const left = slice(b, b.bar, at, uid, lengthOf);
    const right = slice(b, at, end(b), uid, lengthOf).map((r, i) => (i ? r : { ...r, id: uid() }));
    return [...left, ...right];
  });
  return cut ? { ...print, blocks } : print;
}

/** Drags a block's left edge to `bar`. The sound stays where it is in time. */
export function trimStart(print: Print, id: string, bar: number, uid: Uid, lengthOf?: LengthOf): Print {
  const b = print.blocks.find((x) => x.id === id);
  if (!b) return print;
  // it can't reach back before the file begins, or before bar 0
  const earliest = Math.max(0, b.reverse || b.loop ? 0 : b.bar - b.offset / speedOf(b));
  const to = Math.min(end(b) - MIN, Math.max(earliest, bar));
  if (Math.abs(to - b.bar) < EPS) return print;
  const rest = print.blocks.filter((x) => x.id !== id);
  if (to > b.bar) return grown(print, [...rest, ...slice(b, to, end(b), uid, lengthOf)]);
  const by = b.bar - to;
  const shift = (c: Block["gain"]) => (c ?? []).map((p) => ({ ...p, at: p.at + by }));
  const longer: Block = { ...b, bar: to, bars: b.bars + by, offset: b.reverse || b.loop ? b.offset : Math.max(0, b.offset - by * speedOf(b)), gain: shift(b.gain), bloom: shift(b.bloom), moves: (b.moves ?? []).map((m) => ({ ...m, at: m.at + by })) };
  return place(print, rest, [longer], uid, lengthOf);
}

/** Drags a block's right edge to `to`. */
export function trimEnd(print: Print, id: string, to: number, uid: Uid, lengthOf?: LengthOf): Print {
  const b = print.blocks.find((x) => x.id === id);
  if (!b) return print;
  const bars = Math.max(MIN, to - b.bar);
  if (Math.abs(bars - b.bars) < EPS) return print;
  return place(print, print.blocks.filter((x) => x.id !== id), [{ ...b, bars, fadeOut: Math.min(b.fadeOut, bars) }], uid, lengthOf);
}

/** Slides the sound inside the blocks: positive moves it later in time (reads earlier material). */
export function slip(print: Print, ids: readonly string[], by: number): Print {
  return { ...print, blocks: print.blocks.map((b) => (ids.includes(b.id) ? { ...b, offset: Math.max(0, b.offset - by * speedOf(b)) } : b)) };
}

const shifted = (print: Print, list: Block[], by: number): Block[] => {
  const d = Math.max(by, -Math.min(...list.map((b) => b.bar)));
  return list.map((b) => ({ ...b, bar: b.bar + d, section: b.section ? sectionAt(print, b.bar + d + Math.min(b.bars / 2, 0.5)) : "" }));
};

export function moveBlocks(print: Print, ids: readonly string[], by: number, uid: Uid, lengthOf?: LengthOf): Print {
  const mine = print.blocks.filter((b) => ids.includes(b.id));
  if (!mine.length || Math.abs(by) < EPS) return print;
  return place(print, print.blocks.filter((b) => !ids.includes(b.id)), shifted(print, mine, by), uid, lengthOf);
}

/** Puts copies of `list` down, moved by `by`. Returns the copies' ids too. */
export function copyBlocks(print: Print, list: Block[], by: number, uid: Uid, lengthOf?: LengthOf): { print: Print; ids: string[] } {
  if (!list.length) return { print, ids: [] };
  const copies = shifted(print, list, by).map((b) => ({ ...b, id: uid() }));
  return { print: place(print, print.blocks, copies, uid, lengthOf), ids: copies.map((c) => c.id) };
}

/** Where a voice's lines are, in the song's own bars. The engine's `Phrases` can replace this. */
export function phrasesOf(study: Study | undefined): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, z] of [...(study?.sung ?? [])].sort((x, y) => x[0]! - y[0]!)) {
    const last = out[out.length - 1];
    if (last && a! - last[1] < 0.1) last[1] = Math.max(last[1], z!);
    else out.push([a!, z!]);
  }
  return out;
}

/** Print bars from a block's start to the first word it plays (0 when it starts mid-word or has none). */
export function leadOf(b: Block, lines: readonly (readonly [number, number])[]): number {
  if (b.reverse) return 0;
  const to = b.offset + b.bars * speedOf(b);
  for (const [s, e] of lines) {
    if (e <= b.offset + EPS) continue;
    return s >= to ? 0 : Math.max(0, s - b.offset) / speedOf(b);
  }
  return 0;
}

/**
 * Makes every line a block of its own that starts on its first sound, where it
 * already is. `lines` are in the block's offset units. A line keeps a short tail.
 */
export function cutLines(print: Print, id: string, lines: readonly (readonly [number, number])[], uid: Uid, lengthOf?: LengthOf): { print: Print; ids: string[] } {
  const b = print.blocks.find((x) => x.id === id);
  if (!b || b.reverse) return { print, ids: [] };
  const cut: Block[] = [];
  for (const piece of unroll(b, uid, lengthOf)) {
    const sp = speedOf(piece);
    const from = piece.offset;
    const to = from + piece.bars * sp;
    lines.forEach(([s, e], i) => {
      const a = Math.max(s, from);
      const z = Math.min(to, e + 0.125, lines[i + 1]?.[0] ?? Infinity);
      if (z - a < MIN * sp) return;
      cut.push(...slice(piece, piece.bar + (a - from) / sp, piece.bar + (z - from) / sp, uid, lengthOf).map((x) => ({ ...x, id: uid() })));
    });
  }
  if (!cut.length) return { print, ids: [] };
  return { print: { ...print, blocks: [...print.blocks.filter((x) => x.id !== id), ...cut] }, ids: cut.map((c) => c.id) };
}

/** Puts each block's first word (or its start) on the nearest grid line of the print. */
export function tighten(print: Print, ids: readonly string[], step: number, lead: (b: Block) => number, uid: Uid, lengthOf?: LengthOf): Print {
  const moved = print.blocks
    .filter((b) => ids.includes(b.id))
    .map((b) => {
      const l = lead(b);
      return { ...b, bar: Math.max(0, Math.round((b.bar + l) / step) * step - l) };
    });
  if (moved.every((m) => print.blocks.some((b) => b.id === m.id && Math.abs(b.bar - m.bar) < EPS))) return print;
  return place(print, print.blocks.filter((b) => !ids.includes(b.id)), moved, uid, lengthOf);
}

export const patch = (print: Print, ids: readonly string[], p: Partial<Block>): Print => ({ ...print, blocks: print.blocks.map((b) => (ids.includes(b.id) ? { ...b, ...p } : b)) });
export const removeBlocks = (print: Print, ids: readonly string[]): Print => ({ ...print, blocks: print.blocks.filter((b) => !ids.includes(b.id)) });

/** One lane's blocks taken over by another source (same places, same reading). */
export function duplicateLane(print: Print, from: string, to: string, uid: Uid): Print {
  const mine = print.blocks.filter((b) => b.source === from).map((b) => ({ ...b, id: uid(), source: to }));
  return mine.length ? grown(print, [...print.blocks.filter((b) => b.source !== to), ...mine]) : print;
}
