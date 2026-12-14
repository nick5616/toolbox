/**
 * Rounds (SPEC Phase 27 §2–§3, amended §15): the four-round funnel (Sweep, Good enough, Flaws, Final). The replay
 * rules are the ones in modules/picks/funnel.go; both sides read core/testdata/picks-rounds.json. Pure (no React,
 * no store).
 */
import type { PicksFunnelEvent } from "@/lib/api";
import type { Doc, Funnel } from "./logic";
import { justify, MAX_ROWS, rowHeightFor, totalHeight } from "./wall/layout";

/** Version 3: the sets round is split into Good enough (Round 2) and Flaws (Round 3); the final is Round 4. */
export const FUNNEL_VERSION = 3;
/** Round 1's like cap for n photos: two thirds, rounded up (Go DefaultCap1). */
export function defaultCap1(n: number): number {
  return Math.max(1, Math.floor((2 * n + 2) / 3));
}
/** Photos per plain chunk when there are no setups. */
export const CHUNK_SIZE = 30;

export type Vote = -1 | 0 | 1;
export type RoundNo = 1 | 2 | 3 | 4;
/** The round on screen: 1–4, or 5 = the report. */
export type Screen = 1 | 2 | 3 | 4 | 5;

/** What the votes come to (Go FunnelState). Arrays are by item index. */
export interface FunnelState {
  v1: Vote[];
  v2: Vote[];
  v3: Vote[];
  v4: Vote[];
  liked1: boolean[];
  /** Liked in Round 1 and marked good enough in Round 2: goes to Round 3. */
  good2: boolean[];
  /** Good enough and not cut in Round 3: goes to the final. */
  survives: boolean[];
  /** Survives and liked in the final (after the over-cap trim). */
  picked: boolean[];
  count1: number;
  count2: number;
  count3: number;
  count4: number;
  /** stars[r − 1][i]: item i's standing vote in round r is a super like (Go `FunnelState.Super`). */
  stars: [boolean[], boolean[], boolean[], boolean[]];
}

/** Whether item i carries a super like from `round` or any round before it: the blue star on that round's wall. */
export function starredBy(st: FunnelState, round: number, i: number): boolean {
  for (let k = 0; k < round && k < 4; k++) if (st.stars[k]?.[i]) return true;
  return false;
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
  cap4: number;
  v1: Int8Array;
  v2: Int8Array;
  v3: Int8Array;
  v4: Int8Array;
  /** Super likes per round (1 = the standing vote is a super like). */
  s: [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  /** Index of each item's latest Round 4 like event (0 = none, as in Go). */
  last: Int32Array;
  liked: number;
  picked: number;
}

const cache = new WeakMap<object, Raw>();

function newRaw(n: number, cap1: number, cap4: number): Raw {
  return {
    n,
    cap1,
    cap4,
    v1: new Int8Array(n),
    v2: new Int8Array(n),
    v3: new Int8Array(n),
    v4: new Int8Array(n),
    s: [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)],
    last: new Int32Array(n),
    liked: 0,
    picked: 0,
  };
}

function cloneRaw(r: Raw): Raw {
  return { ...r, v1: r.v1.slice(), v2: r.v2.slice(), v3: r.v3.slice(), v4: r.v4.slice(), s: [r.s[0].slice(), r.s[1].slice(), r.s[2].slice(), r.s[3].slice()], last: r.last.slice() };
}

/** Whether item i is good enough (liked in Round 1 and marked in Round 2). */
function good(r: Raw, i: number): boolean {
  return r.v1[i] === 1 && r.v2[i] === 1;
}

/** Whether item i goes to the final (good enough and not cut). */
function survives(r: Raw, i: number): boolean {
  return good(r, i) && r.v3[i] !== -1;
}

/** Whether item i counts toward the final's picks. */
function pick(r: Raw, i: number): number {
  return r.v4[i] === 1 && survives(r, i) ? 1 : 0;
}

/** Applies event number `k`; false when the replay ignores it (nothing changed). */
function apply(r: Raw, e: PicksFunnelEvent, k: number): boolean {
  const { i, v } = e;
  if (!Number.isInteger(i) || i < 0 || i >= r.n || v < -1 || v > 1) return false;
  if (e.r === 4 && v === 1) r.last[i] = k;
  const star = v === 1 && e.s === 1 ? 1 : 0;
  switch (e.r) {
    case 1: {
      if (v === 1) {
        if (r.v1[i] === 1) {
          r.s[0][i] = star; // a like on a like only changes the star
          return true;
        }
        if (r.liked >= r.cap1) return false;
        r.liked++;
      } else if (r.v1[i] === 1) {
        r.liked--;
      }
      const before = pick(r, i);
      r.v1[i] = v;
      r.s[0][i] = star;
      r.picked += pick(r, i) - before;
      return true;
    }
    case 2: {
      if (r.v1[i] !== 1) return false;
      const before = pick(r, i);
      r.v2[i] = v;
      r.s[1][i] = star;
      r.picked += pick(r, i) - before;
      return true;
    }
    case 3: {
      if (!good(r, i)) return false;
      const before = pick(r, i);
      r.v3[i] = v;
      r.s[2][i] = star;
      r.picked += pick(r, i) - before;
      return true;
    }
    case 4: {
      if (!survives(r, i)) return false;
      if (v === 1 && r.v4[i] !== 1 && r.picked >= r.cap4) return false;
      const before = pick(r, i);
      r.v4[i] = v;
      r.s[3][i] = star;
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
  if (hit && hit.n === n && hit.cap1 === f.cap1 && hit.cap4 === f.cap4) return hit;
  const r = newRaw(n, f.cap1, f.cap4);
  for (let k = 0; k < f.events.length; k++) apply(r, f.events[k] as PicksFunnelEvent, k);
  cache.set(f.events, r);
  return r;
}

/** Replays the funnel's events (§15.1). A doc without a funnel gives an all-zero state. */
export function replayRounds(doc: Doc): FunnelState {
  const n = doc.items.length;
  const f = doc.funnel;
  const st: FunnelState = {
    v1: new Array<Vote>(n).fill(0),
    v2: new Array<Vote>(n).fill(0),
    v3: new Array<Vote>(n).fill(0),
    v4: new Array<Vote>(n).fill(0),
    liked1: new Array<boolean>(n).fill(false),
    good2: new Array<boolean>(n).fill(false),
    survives: new Array<boolean>(n).fill(false),
    picked: new Array<boolean>(n).fill(false),
    count1: 0,
    count2: 0,
    count3: 0,
    count4: 0,
    stars: [new Array<boolean>(n).fill(false), new Array<boolean>(n).fill(false), new Array<boolean>(n).fill(false), new Array<boolean>(n).fill(false)],
  };
  if (!f) return st;
  const raw = rawOf(doc, f);
  for (let i = 0; i < n; i++) {
    st.v1[i] = raw.v1[i] as Vote;
    st.v2[i] = raw.v2[i] as Vote;
    st.v3[i] = raw.v3[i] as Vote;
    st.v4[i] = raw.v4[i] as Vote;
    for (let k = 0; k < 4; k++) st.stars[k as 0 | 1 | 2 | 3][i] = raw.s[k as 0 | 1 | 2 | 3][i] === 1;
  }
  // Going back can bring more than Cap4 earlier final likes back to life; the earliest (by their latest like
  // event) keep their place.
  let over = raw.picked - f.cap4;
  if (over > 0) {
    const live: number[] = [];
    for (let i = 0; i < n; i++) if (pick(raw, i) === 1) live.push(i);
    live.sort((a, b) => (raw.last[b] as number) - (raw.last[a] as number));
    for (const i of live) {
      if (over <= 0) break;
      st.v4[i] = 0;
      st.stars[3][i] = false;
      over--;
    }
  }
  for (let i = 0; i < n; i++) {
    const liked = st.v1[i] === 1;
    const g = liked && st.v2[i] === 1;
    const surv = g && st.v3[i] !== -1;
    st.liked1[i] = liked;
    st.good2[i] = g;
    st.survives[i] = surv;
    st.picked[i] = surv && st.v4[i] === 1;
    if (liked) st.count1++;
    if (g) st.count2++;
    if (surv) st.count3++;
    if (st.picked[i]) st.count4++;
  }
  return st;
}

/** The doc with a funnel started (cap1 = two thirds of the photos, cap4 = target, round 1, reached 1, seen1 −1); unchanged if it has one. */
export function startFunnel(doc: Doc, nowMs: number): Doc {
  if (doc.funnel) return doc;
  return {
    ...doc,
    funnel: { version: FUNNEL_VERSION, started: nowMs, cap1: defaultCap1(doc.items.length), cap4: doc.target, round: 1, reached: 1, seen1: -1, visited2: [], visited3: [], events: [], finished: 0 },
  };
}

type VoteKey = "v1" | "v2" | "v3" | "v4";
const KEY: Record<RoundNo, VoteKey> = { 1: "v1", 2: "v2", 3: "v3", 4: "v4" };

/**
 * Whether voting `v` in `round` changes nothing for a photo showing `cur`. Round 3 ("Flaws") only has cut or not:
 * keep (1) and untouched (0) are the same thing there. Everywhere else the three values are distinct.
 */
function sameVote(round: RoundNo, cur: number, v: number): boolean {
  return round === 3 ? (cur === -1) === (v === -1) : cur === v;
}

/** Whether `round` takes item i right now (Round 2 the Round 1 likes, Round 3 the good-enough photos, Round 4 the survivors). */
function eligible(r: Raw, round: RoundNo, i: number): boolean {
  return round === 1 || (round === 2 ? r.v1[i] === 1 : round === 3 ? good(r, i) : survives(r, i));
}

/**
 * The doc with one more vote (T = nowMs − started), or null when the replay would ignore it (over a cap, a photo not
 * eligible in that round, or no change). The UI shows the cap refusal when this returns null for a like.
 */
export function vote(doc: Doc, round: RoundNo, item: number, v: Vote, nowMs: number, star = false): Doc | null {
  const f = doc.funnel;
  if (!f) return null;
  const s = star && v === 1;
  const e: PicksFunnelEvent = { r: round, i: item, v, t: Math.max(0, nowMs - f.started), ...(s ? { s: 1 } : {}) };
  const raw = rawOf(doc, f);
  const next = cloneRaw(raw);
  if (!apply(next, e, f.events.length)) return null;
  // No change: judged on what the person sees (after the over-cap trim, which is rare).
  const cur = raw.picked > f.cap4 ? (replayRounds(doc)[KEY[round]][item] as number) : (raw[KEY[round]][item] as number);
  if (sameVote(round, cur, v) && (raw.s[round - 1]?.[item] === 1) === s) return null;
  const events = [...f.events, e];
  cache.set(events, next);
  return { ...doc, funnel: { ...f, events, finished: 0 } };
}

/** The batch number the next mass operation should use: one more than any in the events. */
export function nextBatch(doc: Doc): number {
  const ev = doc.funnel?.events ?? [];
  let m = 0;
  for (const e of ev) if ((e.b ?? 0) > m) m = e.b ?? 0;
  return m + 1;
}

/** The result of `voteMany`: the doc, the items that changed, and the likes the cap refused (in the order given). */
export interface VoteManyResult {
  doc: Doc;
  applied: number[];
  refused: number[];
}

/**
 * Mass vote (SPEC §13): `v` for every item in `items`, in that order, as one batch (`b: batch`, undone together).
 * Items the round doesn't take and votes that change nothing are skipped silently (in neither list); a like that
 * would pass the cap is `refused`. One clone of the cached replay, then one event per applied item.
 */
export function voteMany(doc: Doc, round: RoundNo, items: readonly number[], v: Vote, nowMs: number, batch: number, star = false): VoteManyResult {
  const f = doc.funnel;
  if (!f || items.length === 0) return { doc, applied: [], refused: [] };
  const raw = rawOf(doc, f);
  const next = cloneRaw(raw);
  const arr = next[KEY[round]];
  // What the person sees can differ from the raw replay only after the rare over-cap trim.
  const shown = raw.picked > f.cap4 ? replayRounds(doc)[KEY[round]] : null;
  const t = Math.max(0, nowMs - f.started);
  const s = star && v === 1;
  const stars = next.s[round - 1] as Uint8Array;
  const events: PicksFunnelEvent[] = f.events.slice();
  const applied: number[] = [];
  const refused: number[] = [];
  for (const i of items) {
    if (!Number.isInteger(i) || i < 0 || i >= next.n) continue;
    if (!eligible(next, round, i)) continue;
    const cur = shown ? (shown[i] as number) : (arr[i] as number);
    if (sameVote(round, cur, v) && (stars[i] === 1) === s) continue;
    if (v === 1 && round === 1 && next.v1[i] !== 1 && next.liked >= next.cap1) {
      refused.push(i);
      continue;
    }
    if (v === 1 && round === 4 && next.v4[i] !== 1 && next.picked >= next.cap4) {
      refused.push(i);
      continue;
    }
    const e: PicksFunnelEvent = { r: round, i, v, t, b: batch, ...(s ? { s: 1 } : {}) };
    if (!apply(next, e, events.length)) continue;
    events.push(e);
    applied.push(i);
  }
  if (applied.length === 0) return { doc, applied, refused };
  cache.set(events, next);
  return { doc: { ...doc, funnel: { ...f, events, finished: 0 } }, applied, refused };
}

/**
 * The doc without its last event and every event right before it with the same non-zero batch number, and those
 * events (oldest first, for redo); null when there is none.
 */
export function undoVote(doc: Doc): { doc: Doc; events: PicksFunnelEvent[] } | null {
  const f = doc.funnel;
  if (!f || f.events.length === 0) return null;
  const last = f.events[f.events.length - 1] as PicksFunnelEvent;
  const b = last.b ?? 0;
  let from = f.events.length - 1;
  if (b > 0) while (from > 0 && (f.events[from - 1] as PicksFunnelEvent).b === b) from--;
  return { doc: { ...doc, funnel: { ...f, events: f.events.slice(0, from) } }, events: f.events.slice(from) };
}

/** The doc with `events` pushed back (redo of a vote or a whole batch). */
export function redoVote(doc: Doc, events: readonly PicksFunnelEvent[]): Doc {
  const f = doc.funnel;
  if (!f || events.length === 0) return doc;
  const all = [...f.events, ...events];
  const raw = cache.get(f.events);
  if (raw && raw.n === doc.items.length && raw.cap1 === f.cap1 && raw.cap4 === f.cap4) {
    const next = cloneRaw(raw);
    for (let k = 0; k < events.length; k++) apply(next, events[k] as PicksFunnelEvent, f.events.length + k);
    cache.set(all, next);
  }
  return { ...doc, funnel: { ...f, events: all } };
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
 * round 3 the good-enough photos of the set `setKey`; round 4 every survivor.
 */
export function roundItems(doc: Doc, st: FunnelState, round: RoundNo, setKey?: number, chunks?: boolean): number[] {
  const n = doc.items.length;
  if (round === 1) return Array.from({ length: n }, (_, i) => i);
  if (round === 2 || round === 3) {
    const set = setsOf(doc, chunks).find((s) => s.key === setKey);
    const on = round === 2 ? st.liked1 : st.good2;
    return set ? set.items.filter((i) => on[i] === true) : [];
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (st.survives[i]) out.push(i);
  return out;
}

/** The default rows per screen: clamp(round(viewportH / 180), 3, 10). */
export function defaultRows(viewportH: number): number {
  return Math.min(10, Math.max(3, Math.round(viewportH / 180)));
}

/** Fit: the fewest rows per screen (≤ MAX_ROWS, continuous to 0.01) at which every photo fits on one screen, or null if none does. */
export function fitRows(aspects: readonly number[], width: number, viewportH: number): number | null {
  if (aspects.length === 0) return 1;
  const fits = (r: number) => totalHeight(justify(aspects, width, rowHeightFor(r, viewportH))) <= viewportH + 1e-6;
  // Justified rows come out shorter than the target height, so whole rows per screen leave a gap at the bottom.
  // The rows-per-screen value is continuous: find the smallest (largest photos) that still fits, to 0.01.
  let hi = -1;
  for (let r = 1; r <= MAX_ROWS; r++) {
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
 * rows per screen from 1 to MAX_ROWS in steps of 0.02, shrinks a layout that is too tall to the screen (narrower, centred),
 * and keeps the one with the most photo area. Null when nothing fits even at the most rows without shrinking below half width.
 */
export function fitLayout(aspects: readonly number[], width: number, viewportH: number): FitLayout | null {
  if (aspects.length === 0 || width <= 0 || viewportH <= 0) return { rows: 1, widthScale: 1 };
  let best: FitLayout | null = null;
  let bestArea = -1;
  let lastTotal = -1;
  for (let r = 1; r <= MAX_ROWS + 1e-9; r += 0.02) {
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
  const a = it && it.w > 0 && it.h > 0 ? it.w / it.h : 1.5;
  return rotOf(doc, item) % 180 === 0 ? a : 1 / a; // turned a quarter: on its side
}

/** How far a photo is turned on screen, clockwise: 0, 90, 180 or 270 (Go's `NormRot`). */
export function rotOf(doc: Doc, item: number): number {
  return normRot(doc.items[item]?.rot ?? 0);
}

export function normRot(r: number): number {
  if (!Number.isFinite(r)) return 0;
  const n = ((Math.round(r) % 360) + 360) % 360;
  return (Math.floor((n + 45) / 90) * 90) % 360;
}

/** Turns photos a quarter clockwise (1) or anticlockwise (−1); the file is never touched. */
export function rotateItems(doc: Doc, items: readonly number[], dir: 1 | -1): Doc {
  const set = new Set(items.filter((i) => doc.items[i] !== undefined));
  if (set.size === 0) return doc;
  return {
    ...doc,
    items: doc.items.map((it, i) => {
      if (!set.has(i)) return it;
      const rot = normRot((it.rot ?? 0) + dir * 90);
      if (rot === 0) {
        const { rot: _old, ...rest } = it;
        return rest;
      }
      return { ...it, rot };
    }),
  };
}
