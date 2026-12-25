/**
 * Beat matching. One song's drums drive; every other song is put where its
 * beats fall on theirs and its phrases turn over with theirs, and is kept
 * there. Only plain sums here: the board (store.ts) does the moving.
 */
import { mod } from "../storeMix";

/** What listening found of a file's rhythm. */
export interface Hits {
  ms: readonly number[];
  amt: readonly number[];
  bpm: number;
  firstMs: number;
  /** Every downbeat, when the tempo wanders; the copies in the session's tempo follow them. */
  barsMs?: readonly number[] | null;
}

const BINS = 480;
/** Fewer hits than this say nothing about where the beat is. */
const ENOUGH = 24;
/** The most a grid is corrected by, seconds: more is another beat, not a late one. */
const REACH = 0.045;

/** Where in the session's bar a song hits, and how hard: one bar, folded. `barSec` and `rate` as the song plays now. */
export function groove(h: Hits, rate: number, barSec: number): Float32Array | null {
  if (!(h.bpm > 0) || h.ms.length < ENOUGH || !(barSec > 0)) return null;
  const own = 240_000 / h.bpm;
  const bars = h.barsMs && h.barsMs.length > 2 ? h.barsMs : null;
  const raw = new Float32Array(BINS);
  let k = 0;
  for (let i = 0; i < h.ms.length; i++) {
    const ms = h.ms[i]!;
    let bar = (ms - h.firstMs) / own;
    if (bars) {
      while (k < bars.length - 2 && bars[k + 1]! <= ms) k++;
      const len = bars[k + 1]! - bars[k]!;
      bar = k + (ms - bars[k]!) / (len > 0 ? len : own);
    }
    const at = mod((bar * own) / 1000 / rate, barSec) / barSec;
    raw[Math.floor(at * BINS) % BINS]! += h.amt[i] ?? 0.5;
  }
  // a hit is a small hill, so near misses still meet
  const out = new Float32Array(BINS);
  const wide = Math.max(1, (0.009 / barSec) * BINS);
  const r = Math.ceil(wide * 3);
  for (let i = 0; i < BINS; i++) {
    if (!raw[i]) continue;
    for (let d = -r; d <= r; d++) out[mod(i + d, BINS)]! += raw[i]! * Math.exp(-(d * d) / (2 * wide * wide));
  }
  let mean = 0;
  for (const v of out) mean += v / BINS;
  let power = 0;
  for (let i = 0; i < BINS; i++) power += (out[i]! -= mean) ** 2;
  if (power < 1e-9) return null;
  const by = 1 / Math.sqrt(power);
  for (let i = 0; i < BINS; i++) out[i]! *= by;
  return out;
}

export interface Match {
  /** How far along the song is moved so its beats meet the driver's, seconds. */
  sec: number;
  /** How well they meet, -1..1. */
  fit: number;
}

/** The small move that puts one groove on the other; a whole half-beat or beat only when its own grid is plainly wrong. */
export function match(driver: Float32Array | null, song: Float32Array | null, barSec: number): Match {
  if (!driver || !song) return { sec: 0, fit: 0 };
  const at = (lag: number) => {
    let v = 0;
    for (let i = 0; i < BINS; i++) v += driver[i]! * song[mod(i + lag, BINS)]!;
    return v;
  };
  const reach = Math.max(1, Math.round((REACH / barSec) * BINS));
  const best = (around: number) => {
    let top = { lag: around, v: at(around) };
    for (let d = -reach; d <= reach; d++) {
      const v = at(around + d);
      if (v > top.v + 1e-6) top = { lag: around + d, v };
    }
    return top;
  };
  const here = best(0);
  const still = at(0);
  let pick = here.v > still + 0.04 ? here : { lag: 0, v: still };
  for (let e = 1; e < 8; e++) {
    const o = best((e * BINS) / 8);
    if (o.v > 0.55 && o.v > here.v + 0.16 && o.v > pick.v) pick = o;
  }
  const lag = pick.lag > BINS / 2 ? pick.lag - BINS : pick.lag;
  return { sec: (lag / BINS) * barSec, fit: pick.v };
}

/** How far a place is from where it should be, the short way round, seconds. */
export const drift = (place: number, want: number, barSec: number): number => mod(place - want + barSec / 2, barSec) - barSec / 2;

export interface Part {
  bar: number;
  bars: number;
}

/** How far into its phrase a song is at this bar: phrases are eight bars, counted from where its part began. */
export function phraseAt(parts: readonly Part[], bar: number): number {
  const part = [...parts].reverse().find((p) => p.bar <= bar);
  return (bar - (part?.bar ?? 0)) % 8;
}

export interface Landing {
  parts: readonly Part[];
  /** Its loop, bars. */
  bars: number;
  /** How far into its phrase the driver will be. */
  phrase: number;
  /** How much of what is wanted sounds in a bar of it, 0..1. */
  sounds(bar: number): number;
  /** Look from this bar on (what comes soonest wins); missing = the first good place. */
  after?: number;
}

/** The bar a song comes in at, so its parts turn over with the driver's and it has something to say; null = nowhere. */
export function landing(l: Landing): number | null {
  if (l.bars <= 0) return null;
  const lines: number[] = [];
  for (const p of l.parts.length ? l.parts : [{ bar: 0, bars: l.bars }]) for (let b = p.bar; b < p.bar + p.bars; b += 8) lines.push(b);
  const said = (bar: number) => {
    let v = 0;
    // what it says first counts most: she is waiting for it
    for (let i = 0; i < 8; i++) v += (l.sounds(mod(bar + i, l.bars)) * (i < 2 ? 3 : 1)) / 12;
    return v;
  };
  const all = lines.map((line) => mod(line + l.phrase, l.bars)).map((bar) => ({ bar, v: said(bar) }));
  const most = Math.max(...all.map((x) => x.v));
  if (most < 0.05) return null;
  const good = all.filter((x) => x.v >= most * (l.after === undefined ? 0.7 : 0.6));
  const from = l.after ?? 0;
  return good.sort((a, b) => mod(a.bar - from, l.bars) - mod(b.bar - from, l.bars))[0]!.bar;
}
