/**
 * Rounds (SPEC Phase 27 §2–§3): the three-round funnel. The replay rules are the ones in
 * modules/picks/funnel.go; both sides read core/testdata/picks-rounds.json. Pure (no React, no store).
 */
import type { PicksFunnelEvent } from "@/lib/api";
import type { Doc, Funnel } from "./logic";
import { justify, rowHeightFor, totalHeight } from "./wall/layout";

export const FUNNEL_VERSION = 1;
export const DEFAULT_CAP1 = 400;
/** Photos per plain chunk when there are no setups. */
export const CHUNK_SIZE = 30;

export type Vote = -1 | 0 | 1;
export type RoundNo = 1 | 2 | 3;
/** The round on screen: 1–3, or 4 = the report. */
export type Screen = 1 | 2 | 3 | 4;

/** What the votes come to (Go FunnelState). Arrays are by item index. */
export interface FunnelState {
  v1: Vote[];
  v2: Vote[];
  v3: Vote[];
  liked1: boolean[];
  survives: boolean[];
  picked3: boolean[];
  count1: number;
  count2: number;
  count3: number;
}

/** A set of the funnel (Go FunnelSet): a setup, "Not grouped" (key −1) or a plain chunk (key −1000 − n). */
export interface FunnelSet {
  key: number;
  name: string;
  /** Shooting order. */
  items: number[];
}

/**
 * The replay before the final over-cap trim. Kept per events array so a vote applies one event to the last
 * replay instead of replaying thousands (the cache is a WeakMap, so it never outlives its funnel).
 */
interface Raw {
  n: number;
  cap1: number;
  cap3: number;
  v1: Int8Array;
  v2: Int8Array;
  v3: Int8Array;
  /** Index of each item's latest Round 3 like event (0 = none, as in Go). */
  last: Int32Array;
  liked: number;
  picked: number;
}

const cache = new WeakMap<object, Raw>();

function newRaw(n: number, cap1: number, cap3: number): Raw {
  return { n, cap1, cap3, v1: new Int8Array(n), v2: new Int8Array(n), v3: new Int8Array(n), last: new Int32Array(n), liked: 0, picked: 0 };
}

function cloneRaw(r: Raw): Raw {
  return { ...r, v1: r.v1.slice(), v2: r.v2.slice(), v3: r.v3.slice(), last: r.last.slice() };
}

/** Whether item i counts toward the Round 3 picks. */
function pick(r: Raw, i: number): number {
  return r.v3[i] === 1 && r.v1[i] === 1 && r.v2[i] !== -1 ? 1 : 0;
}

/** Applies event number `k`; false when the replay ignores it (nothing changed). */
function apply(r: Raw, e: PicksFunnelEvent, k: number): boolean {
  const { i, v } = e;
  if (!Number.isInteger(i) || i < 0 || i >= r.n || v < -1 || v > 1) return false;
  if (e.r === 3 && v === 1) r.last[i] = k;
  switch (e.r) {
    case 1: {
      if (v === 1) {
        if (r.v1[i] === 1 || r.liked >= r.cap1) return false;
        r.liked++;
      } else if (r.v1[i] === 1) {
        r.liked--;
      }
      const before = pick(r, i);
      r.v1[i] = v;
      r.picked += pick(r, i) - before;
      return true;
    }
    case 2: {
      if (r.v1[i] !== 1) return false;
      const before = pick(r, i);
      r.v2[i] = v;
      r.picked += pick(r, i) - before;
      return true;
    }
    case 3: {
      if (!(r.v1[i] === 1 && r.v2[i] !== -1)) return false;
      if (v === 1 && r.v3[i] !== 1 && r.picked >= r.cap3) return false;
      const before = pick(r, i);
      r.v3[i] = v;
      r.picked += pick(r, i) - before;
      return true;
    }
    default:
      return false;
  }
}

function rawOf(doc: Doc, f: Funnel): Raw {
  const n = doc.items.length;
  const hit = cache.get(f.events);
  if (hit && hit.n === n && hit.cap1 === f.cap1 && hit.cap3 === f.cap3) return hit;
  const r = newRaw(n, f.cap1, f.cap3);
  for (let k = 0; k < f.events.length; k++) apply(r, f.events[k] as PicksFunnelEvent, k);
  cache.set(f.events, r);
  return r;
}

/** Replays the funnel's events (§3.2). A doc without a funnel gives an all-zero state. */
export function replayRounds(doc: Doc): FunnelState {
  const n = doc.items.length;
  const f = doc.funnel;
  const st: FunnelState = {
    v1: new Array<Vote>(n).fill(0),
    v2: new Array<Vote>(n).fill(0),
    v3: new Array<Vote>(n).fill(0),
    liked1: new Array<boolean>(n).fill(false),
    survives: new Array<boolean>(n).fill(false),
    picked3: new Array<boolean>(n).fill(false),
    count1: 0,
    count2: 0,
    count3: 0,
  };
  if (!f) return st;
  const raw = rawOf(doc, f);
  for (let i = 0; i < n; i++) {
    st.v1[i] = raw.v1[i] as Vote;
    st.v2[i] = raw.v2[i] as Vote;
    st.v3[i] = raw.v3[i] as Vote;
  }
  // Going back can bring more than Cap3 earlier Round 3 likes back to life; the earliest (by their latest like
  // event) keep their place.
  let over = raw.picked - f.cap3;
  if (over > 0) {
    const live: number[] = [];
    for (let i = 0; i < n; i++) if (pick(raw, i) === 1) live.push(i);
    live.sort((a, b) => (raw.last[b] as number) - (raw.last[a] as number));
    for (const i of live) {
      if (over <= 0) break;
      st.v3[i] = 0;
      over--;
    }
  }
  for (let i = 0; i < n; i++) {
    const liked = st.v1[i] === 1;
    const surv = liked && st.v2[i] !== -1;
    st.liked1[i] = liked;
    st.survives[i] = surv;
    st.picked3[i] = surv && st.v3[i] === 1;
    if (liked) st.count1++;
    if (surv) st.count2++;
    if (st.picked3[i]) st.count3++;
  }
  return st;
}

/** The doc with a funnel started (cap1 400, cap3 = target, round 1, reached 1, seen1 −1); unchanged if it has one. */
export function startFunnel(doc: Doc, nowMs: number): Doc {
  if (doc.funnel) return doc;
  return {
    ...doc,
    funnel: { version: FUNNEL_VERSION, started: nowMs, cap1: DEFAULT_CAP1, cap3: doc.target, round: 1, reached: 1, seen1: -1, visited2: [], events: [], finished: 0 },
  };
}

/**
 * The doc with one more vote (T = nowMs − started), or null when the replay would ignore it (over a cap, a photo not
 * eligible in that round, or no change). The UI shows the cap refusal when this returns null for a like.
 */
export function vote(doc: Doc, round: RoundNo, item: number, v: Vote, nowMs: number): Doc | null {
  const f = doc.funnel;
  if (!f) return null;
  const e: PicksFunnelEvent = { r: round, i: item, v, t: Math.max(0, nowMs - f.started) };
  const raw = rawOf(doc, f);
  const next = cloneRaw(raw);
  if (!apply(next, e, f.events.length)) return null;
  // No change: judged on what the person sees (after the over-cap trim, which is rare).
  const cur = raw.picked > f.cap3 ? (replayRounds(doc)[round === 1 ? "v1" : round === 2 ? "v2" : "v3"][item] as number) : (round === 1 ? raw.v1 : round === 2 ? raw.v2 : raw.v3)[item];
  if (cur === v) return null;
  const events = [...f.events, e];
  cache.set(events, next);
  return { ...doc, funnel: { ...f, events, finished: 0 } };
}

/** The doc without its last event, and the event (for redo); null when there is none. */
export function undoVote(doc: Doc): { doc: Doc; event: PicksFunnelEvent } | null {
  const f = doc.funnel;
  if (!f || f.events.length === 0) return null;
  const event = f.events[f.events.length - 1] as PicksFunnelEvent;
  return { doc: { ...doc, funnel: { ...f, events: f.events.slice(0, -1) } }, event };
}

/** The doc with `event` pushed back (redo). */
export function redoVote(doc: Doc, event: PicksFunnelEvent): Doc {
  const f = doc.funnel;
  if (!f) return doc;
  const events = [...f.events, event];
  const raw = cache.get(f.events);
  if (raw && raw.n === doc.items.length && raw.cap1 === f.cap1 && raw.cap3 === f.cap3) {
    const next = cloneRaw(raw);
    apply(next, event, f.events.length);
    cache.set(events, next);
  }
  return { ...doc, funnel: { ...f, events } };
}

/** The sets in shooting order (§3.4; Go FunnelSets): chunks when asked or when the doc has no setups. */
export function setsOf(doc: Doc, chunks?: boolean): FunnelSet[] {
  const n = doc.items.length;
  const out: FunnelSet[] = [];
  if (chunks || doc.setups.length === 0) {
    for (let c = 0; c * CHUNK_SIZE < n; c++) {
      const lo = c * CHUNK_SIZE;
      const hi = Math.min((c + 1) * CHUNK_SIZE, n);
      const items: number[] = [];
      for (let i = lo; i < hi; i++) items.push(i);
      out.push({ key: -1000 - c, name: `Photos ${lo + 1}–${hi}`, items });
    }
    return out;
  }
  const inSetup = new Array<boolean>(n).fill(false);
  for (const g of doc.setups) {
    const items: number[] = [];
    for (const i of g.items) {
      if (i >= 0 && i < n && !inSetup[i]) {
        inSetup[i] = true;
        items.push(i);
      }
    }
    if (items.length === 0) continue;
    items.sort((a, b) => a - b);
    out.push({ key: g.id, name: g.name === "" ? `Setup ${g.id + 1}` : g.name, items });
  }
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (!inSetup[i]) rest.push(i);
  if (rest.length > 0) out.push({ key: -1, name: "Not grouped", items: rest });
  // Shooting order: by each set's first photo (the sort is stable).
  out.sort((a, b) => (a.items[0] as number) - (b.items[0] as number));
  return out;
}

/**
 * The photos a round shows, in shooting order: round 1 every item; round 2 the Round 1 likes of the set `setKey`;
 * round 3 every survivor.
 */
export function roundItems(doc: Doc, st: FunnelState, round: RoundNo, setKey?: number, chunks?: boolean): number[] {
  const n = doc.items.length;
  if (round === 1) return Array.from({ length: n }, (_, i) => i);
  if (round === 2) {
    const set = setsOf(doc, chunks).find((s) => s.key === setKey);
    return set ? set.items.filter((i) => st.liked1[i] === true) : [];
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (st.survives[i]) out.push(i);
  return out;
}

/** The default rows per screen: clamp(round(viewportH / 240), 2, 6). */
export function defaultRows(viewportH: number): number {
  return Math.min(6, Math.max(2, Math.round(viewportH / 240)));
}

/** Fit: the fewest rows per screen (≤ 8, continuous to 0.01) at which every photo fits on one screen, or null if none does. */
export function fitRows(aspects: readonly number[], width: number, viewportH: number): number | null {
  if (aspects.length === 0) return 1;
  const fits = (r: number) => totalHeight(justify(aspects, width, rowHeightFor(r, viewportH))) <= viewportH + 1e-6;
  // Justified rows come out shorter than the target height, so whole rows per screen leave a gap at the bottom.
  // The rows-per-screen value is continuous: find the smallest (largest photos) that still fits, to 0.01.
  let hi = -1;
  for (let r = 1; r <= 8; r++) {
    if (fits(r)) {
      hi = r;
      break;
    }
  }
  if (hi < 0) return null;
  if (hi === 1) return 1;
  let lo = hi - 1; // doesn't fit
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi * 100) / 100;
}

/** A Fit layout: rows per screen (continuous) and the share of the width the wall uses (≤ 1, centred). */
export interface FitLayout {
  rows: number;
  widthScale: number;
}

/**
 * Fit (SPEC §4.1, Rounds 2 and 3): the layout that shows every photo on one screen as big as possible. Justified rows
 * jump in height as photos move between rows, so whole rows per screen can leave half the screen empty. This tries
 * rows per screen from 1 to 8 in steps of 0.02, shrinks a layout that is too tall to the screen (narrower, centred),
 * and keeps the one with the most photo area. Null when nothing fits even at 8 rows without shrinking below half width.
 */
export function fitLayout(aspects: readonly number[], width: number, viewportH: number): FitLayout | null {
  if (aspects.length === 0 || width <= 0 || viewportH <= 0) return { rows: 1, widthScale: 1 };
  let best: FitLayout | null = null;
  let bestArea = -1;
  let lastTotal = -1;
  for (let r = 1; r <= 8 + 1e-9; r += 0.02) {
    const rows = justify(aspects, width, rowHeightFor(r, viewportH));
    const total = totalHeight(rows);
    if (Math.abs(total - lastTotal) < 0.5) continue; // the same partition as the step before
    lastTotal = total;
    const s = Math.min(1, viewportH / total);
    if (s < 0.5) continue;
    let area = 0;
    for (const row of rows) for (const t of row.tiles) area += t.width * row.height;
    area *= s * s;
    if (area > bestArea + 1e-6) {
      bestArea = area;
      best = { rows: Math.round(r * 100) / 100, widthScale: Math.round(s * 1000) / 1000 };
    }
  }
  return best;
}

/** The aspect (w / h) the wall uses for an item: its size, else 3:2. */
export function aspectOf(doc: Doc, item: number): number {
  const it = doc.items[item];
  return it && it.w > 0 && it.h > 0 ? it.w / it.h : 1.5;
}
