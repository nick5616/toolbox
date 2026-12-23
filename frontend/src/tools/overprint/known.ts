/**
 * What the ears have versus what the sheet says, and where a song has sound.
 * Pure: everything is worked out from plans, blocks and studies, never from
 * timers.
 */
import type { SoundPlan } from "@/blocks/live-audio/types";
import { ownBarAt, type Block, type Study } from "./model";

/** Seconds of the print, [from, to). */
export type Span = [number, number];

const without = (x: unknown) => JSON.stringify(x, (k, v: unknown) => (k === "id" ? undefined : v));

export function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Where two plans would sound different. */
export function diffPlans(was: SoundPlan, now: SoundPlan): Span[] {
  const whole: Span[] = [[0, Math.max(was.seconds, now.seconds)]];
  if (was.tempoBpm !== now.tempoBpm || without(was.master) !== without(now.master)) return whole;
  const spans: Span[] = [];
  const ids = new Set([...was.lanes, ...now.lanes].map((l) => l.id));
  for (const id of ids) {
    const a = was.lanes.find((l) => l.id === id);
    const b = now.lanes.find((l) => l.id === id);
    const strip = (l: typeof a) => (l ? without([l.gainDb, l.pan, l.inserts, l.duck, l.swing, l.swingSlice]) : "");
    const all = strip(a) !== strip(b);
    const before = new Map((a?.clips ?? []).map((c) => [without(c), c]));
    const after = new Map((b?.clips ?? []).map((c) => [without(c), c]));
    for (const [k, c] of before) if (all || !after.has(k)) spans.push([c.atSec, c.atSec + c.sec]);
    for (const [k, c] of after) if (all || !before.has(k)) spans.push([c.atSec, c.atSec + c.sec]);
  }
  const events = (p: SoundPlan) => new Map((p.events ?? []).map((e) => [without(e), e.sec]));
  const [x, y] = [events(was), events(now)];
  for (const [k, sec] of x) if (!y.has(k)) spans.push([sec, sec + 1]);
  for (const [k, sec] of y) if (!x.has(k)) spans.push([sec, sec + 1]);
  return mergeSpans(spans);
}

export interface Facts {
  playing: boolean;
  /** The playhead, seconds. */
  sec: number;
  /** The sheet has changed and the engine hasn't been given it yet. */
  feeding: boolean;
  /**
   * The last change needs copies that aren't made yet: "old" = none of it can
   * be heard until they are, "rough" = it is heard, bent to tempo until then.
   */
  making: "" | "old" | "rough";
  progress: number;
  /** Where the last change sounds different. Empty = nothing to hear. */
  spans: Span[];
  /** The playhead has been inside the change since it was made. */
  heard: boolean;
}

export type Ears =
  | { state: "quiet" }
  | { state: "making"; percent: number }
  | { state: "rough"; percent: number }
  /** Playing, and what sounds now has the change. */
  | { state: "now" }
  | { state: "coming"; sec: number }
  | { state: "behind"; sec: number }
  /** Stopped with a change she hasn't heard. */
  | { state: "replay"; sec: number };

export function ears(f: Facts): Ears {
  const percent = Math.round(100 * Math.min(1, Math.max(0, f.progress)));
  if (f.feeding || f.making === "old") return { state: "making", percent };
  if (f.making === "rough") return { state: "rough", percent };
  if (!f.spans.length) return { state: "quiet" };
  if (!f.playing) return f.heard ? { state: "quiet" } : { state: "replay", sec: f.spans[0]![0] };
  if (f.spans.some(([a, b]) => f.sec >= a && f.sec < b)) return { state: "now" };
  if (f.heard) return { state: "quiet" };
  const ahead = f.spans.find(([a]) => a > f.sec);
  return ahead ? { state: "coming", sec: ahead[0] } : { state: "behind", sec: f.spans[0]![0] };
}

/** Whether what's new in a plan is played bent to tempo (its stretched copy isn't made yet). */
export function isRough(was: SoundPlan, now: SoundPlan): boolean {
  const before = new Set(was.lanes.flatMap((l) => l.clips ?? []).map(without));
  return now.lanes.some((l) => (l.clips ?? []).some((c) => Math.abs(c.rate - 1) > 1e-3 && !before.has(without(c))));
}

// ---------- where a song has sound ----------

/** Below this a quarter bar is silence. */
export const QUIET = 0.04;

const loud = (s: Study, q: number) => (s.energy[q] ?? 0) > QUIET;

/** Silences of a bar or more, in the song's own bars. */
export function silences(s: Study): Span[] {
  const n = Math.max(s.energy.length, Math.ceil(s.bars * 4));
  const out: Span[] = [];
  let from = -1;
  for (let q = 0; q <= n; q++) {
    if (q < n && !loud(s, q)) {
      if (from < 0) from = q;
    } else {
      if (from >= 0 && q - from >= 4) out.push([from / 4, q / 4]);
      from = -1;
    }
  }
  return out;
}

/** The first bar line at or before the first sound at or after `from`; -1 when there is none. */
export function firstSound(s: Study, from: number): number {
  for (let q = Math.max(0, Math.round(from * 4)); q < s.energy.length; q++) if (loud(s, q)) return Math.floor(q / 4);
  return -1;
}

export interface Phrase {
  bar: number;
  bars: number;
}

/**
 * Where a voice's lines start and end (whole bars); for anything else, eight-bar
 * stretches counted from its first sound.
 */
export function phrases(s: Study): Phrase[] {
  const total = Math.max(1, Math.ceil(s.bars));
  const out: Phrase[] = [];
  if (s.sung.length) {
    const lines: Span[] = [];
    for (const [a, b] of s.sung) {
      const last = lines[lines.length - 1];
      if (last && a! - last[1] < 0.5 && b! - last[0] <= 8) last[1] = b!;
      else lines.push([a!, b!]);
    }
    for (const [a, b] of lines) {
      const bar = Math.max(0, Math.floor(a + 0.25));
      const end = Math.min(total, Math.ceil(b - 0.25));
      const prev = out[out.length - 1];
      // short lines that share a bar or follow straight on are one phrase
      if (prev && bar <= prev.bar + prev.bars && end - prev.bar <= 8) prev.bars = Math.max(prev.bars, end - prev.bar);
      else out.push({ bar, bars: Math.max(1, end - bar) });
    }
    return out;
  }
  for (let bar = firstSound(s, 0); bar >= 0 && bar < total; bar = firstSound(s, bar + 8)) out.push({ bar, bars: Math.min(8, total - bar) });
  return out;
}

/** The first phrase worth taking: two bars or more of it. */
export function firstPhrase(s: Study): Phrase {
  const all = phrases(s);
  return all.find((p) => p.bars >= 4) ?? all.find((p) => p.bars >= 2) ?? all[0] ?? { bar: 0, bars: Math.min(8, Math.max(1, Math.ceil(s.bars))) };
}

export interface Snapped extends Phrase {
  /** Nothing plays anywhere in it. */
  silent: boolean;
}

/** A chosen stretch never starts in silence: it jumps to the first sound in it. */
export function snapStretch(s: Study, from: number, bars: number): Snapped {
  const near = phrases(s).find((p) => Math.abs(p.bar - from) <= 1 && p.bar !== from);
  const at = near ? near.bar : from;
  const sound = firstSound(s, at);
  if (sound < 0 || sound >= from + bars) return { bar: from, bars, silent: true };
  const bar = Math.max(at, sound);
  return { bar, bars: Math.max(1, from + bars - bar), silent: false };
}

// ---------- what a print uses of a song ----------

/** The stretches of its song (own bars) that a source's blocks read. */
export function usedSpans(blocks: Block[], f: number, ownLength: number): Span[] {
  const out: Span[] = [];
  for (const b of blocks) {
    if (b.muted) continue;
    const span = b.loop ? (b.loopBars > 0 ? b.loopBars : ownLength * f - b.offset) : b.bars * (b.speed || 1);
    const read = Math.min(b.bars * (b.speed || 1), span > 0 ? span : b.bars);
    out.push([b.offset / f, (b.offset + read) / f]);
  }
  return mergeSpans(out);
}

/** The own bar a source is being read at, at print bar `t` (null when it isn't). */
export function readingAt(blocks: Block[], t: number, f: number, ownLength: number): number | null {
  const b = blocks.find((x) => !x.muted && t >= x.bar && t < x.bar + x.bars);
  return b ? ownBarAt(b, t, f, ownLength) : null;
}
