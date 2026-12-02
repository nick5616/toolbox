/**
 * Elimination (docs/specs/picks-elimination.md): every setup is a cohort,
 * halved set round by set round down to its share; then the sets merge into
 * bigger cohorts that cut less each round, until a final lets the target
 * through. Pure logic (no React, no services, no clock but `now` arguments).
 *
 * The document keeps the cohorts, the target, the heat size and a log of
 * judged heats and jumps; everything else is derived by replaying the log,
 * so Undo drops the last entry. A replay is cached per Elim object (a
 * WeakMap), so `elimState` and `nextHeat` are cheap to call on every render.
 */
import { PicksElimKind, type PicksElimEntry, type PicksElimination } from "@/lib/api";
// logic.ts imports this file too: use its values only inside functions.
import { NOT_THIS, PICKED, REJECTED, type Doc } from "./logic";

export const ELIM_VERSION = 1;
export const MIN_HEAT = 6;
export const MAX_HEAT = 48;
export const DEFAULT_HEAT = 24;
export const HEAT_SIZES = [12, 24, 36, 48] as const;
/** Shares add up to about this many times the target, so the merge has room. */
export const MERGE_FACTOR = 4;

export type ElimEntry = Omit<PicksElimEntry, "cards" | "out"> & { cards: number[]; out: number[] };
/** An elimination with its lists never null. */
export type Elim = Omit<PicksElimination, "groups" | "setups" | "entries"> & {
  groups: number[][];
  setups: number[];
  entries: ElimEntry[];
};

export function normalizeElim(e: PicksElimination | null | undefined): Elim | null {
  if (!e) return null;
  return {
    ...e,
    groups: (e.groups ?? []).map((g) => g ?? []),
    setups: e.setups ?? [],
    entries: (e.entries ?? []).map((x) => ({ ...x, kind: x.kind || PicksElimKind.ElimHeatKind, cards: x.cards ?? [], out: x.out ?? [] })),
  };
}

export interface ElimOptions {
  target: number;
  heatSize: number;
  leaveOutRejected: boolean;
}

/** The cohorts: every setup's items in shooting order (empty ones dropped), then the ungrouped ones; rejected left out when asked. */
export function elimGroups(doc: Doc, leaveOutRejected: boolean): { groups: number[][]; setups: number[] } {
  const n = doc.items.length;
  const seen = new Uint8Array(n);
  const groups: number[][] = [];
  const setups: number[] = [];
  const wanted = (i: number) => !(leaveOutRejected && doc.items[i]?.state === REJECTED);
  doc.setups.forEach((g, si) => {
    const xs: number[] = [];
    for (const i of g.items) {
      if (i >= 0 && i < n && !seen[i]) {
        seen[i] = 1;
        if (wanted(i)) xs.push(i);
      }
    }
    if (xs.length > 0) {
      groups.push(xs);
      setups.push(si);
    }
  });
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (!seen[i] && wanted(i)) rest.push(i);
  if (rest.length > 0) {
    groups.push(rest);
    setups.push(-1);
  }
  return { groups, setups };
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));

/** A new elimination (target and heat size clamped). */
export function startElim(doc: Doc, o: ElimOptions, now: number): Elim {
  const { groups, setups } = elimGroups(doc, o.leaveOutRejected);
  const total = groups.reduce((a, g) => a + g.length, 0);
  return {
    version: ELIM_VERSION,
    groups,
    setups,
    target: clampInt(o.target, 1, Math.max(1, total)),
    heatSize: clampInt(o.heatSize, MIN_HEAT, MAX_HEAT),
    entries: [],
    started: now,
    done: 0,
  };
}

/**
 * What each group brings to the merge. When everything is at most
 * MERGE_FACTOR × target, every group brings all of it (no sets stage);
 * otherwise in proportion to its size (at least 1), topped up from the
 * largest groups until the shares reach the target.
 */
export function sharesFor(sizes: readonly number[], target: number): number[] {
  const total = sizes.reduce((a, b) => a + b, 0);
  const t = Math.max(1, target);
  if (total <= MERGE_FACTOR * t) return sizes.slice();
  const shares = sizes.map((s) => Math.max(1, Math.min(s, Math.round((MERGE_FACTOR * t * s) / total))));
  let sum = shares.reduce((a, b) => a + b, 0);
  if (sum < t) {
    const order = sizes.map((_, g) => g).sort((a, b) => (sizes[b] as number) - (sizes[a] as number) || a - b);
    let grew = true;
    while (sum < t && grew) {
      grew = false;
      for (const g of order) {
        if (sum >= t) break;
        if ((shares[g] as number) < (sizes[g] as number)) {
          shares[g] = (shares[g] as number) + 1;
          sum++;
          grew = true;
        }
      }
    }
  }
  return shares;
}

/**
 * Merge round j with n pictures alive: is it the final, and how many go on?
 * (A round that keeps everyone, kj >= n, can't go on, so it is the final.)
 */
function mergeRound(n: number, j: number, target: number, forced: boolean): { final: boolean; keep: number } {
  const t = Math.max(1, target);
  const kj = Math.floor((n * j + j) / (j + 1)); // ceil(n·j/(j+1))
  const final = forced || n <= t || kj < t + Math.max(2, Math.ceil(t / 4)) || kj >= n;
  return { final, keep: final ? Math.min(t, n) : Math.max(t, kj) };
}

/** Start-screen estimate from group sizes: [total, after the sets, after each merge round…, target], e.g. [1284, 80, 40, 27, 20]. */
export function planFor(sizes: readonly number[], target: number): number[] {
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= 0) return [0];
  const t = clampInt(target, 1, total);
  let n = sharesFor(sizes, t).reduce((a, b) => a + b, 0);
  const out = [total, n];
  for (let j = 1; ; j++) {
    const r = mergeRound(n, j, t, false);
    n = r.keep;
    out.push(n);
    if (r.final) break;
  }
  return out;
}

export type ElimStage = "sets" | "merge" | "final" | "done";

export interface GroupState {
  /** Group index. */
  g: number;
  /** Doc.Setups index or -1. */
  setup: number;
  /** Pictures at start. */
  size: number;
  /** Pictures still in. */
  alive: number;
  /** What it brings to the merge. */
  share: number;
  /** The set round under way (1-based: rounds done + 1). */
  round: number;
  /** Some heats of its current round are judged. */
  midRound: boolean;
  /** Down to its share (or skipped to merging). */
  settled: boolean;
}

export interface ElimState {
  stage: ElimStage;
  /** Everyone still in, pool order (groups concatenated). */
  alive: number[];
  groups: GroupState[];
  /** The merge round under way (1-based; 0 in the sets stage). */
  mergeRound: number;
  /** Merge stage: this round's cohorts as group indexes. */
  cohorts: number[][];
  /** The group of the last judged sets-stage heat (-1 = none). */
  lastGroup: number;
  /** [total, after the sets (once done), after each merge round…, now] (a number equal to the one before it is left out). */
  journey: number[];
}

// ---- replay ----

interface GRun {
  items: readonly number[];
  share: number;
  /** Alive members when the current round began (pool order). */
  roundS: number[];
  seen: number;
  heats: number;
  round: number;
  alive: number;
}

interface MRun {
  j: number;
  n: number;
  final: boolean;
  keep: number;
  cohorts: number[][];
  /** Alive members of each cohort when the round began. */
  members: number[][];
  offsets: number[];
  seen: number[];
  heats: number[];
  aliveIn: number[];
  cohortOf: Int32Array;
  /** Pictures judged in this round. */
  judged: number;
}

interface Replay {
  stage: "sets" | "merge" | "done";
  groups: GRun[];
  m: MRun | null;
  lastGroup: number;
  total: number;
  gone: Uint8Array;
  checkpoints: number[];
  state: ElimState | null;
}

const replays = new WeakMap<Elim, Replay>();

function replayOf(e: Elim): Replay {
  const hit = replays.get(e);
  if (hit) return hit;
  const r = buildReplay(e);
  replays.set(e, r);
  return r;
}

function buildReplay(e: Elim): Replay {
  const G = e.groups.length;
  let max = -1;
  for (const g of e.groups) for (const i of g) if (i > max) max = i;
  const groupOf = new Int32Array(max + 1).fill(-1);
  const gone = new Uint8Array(max + 1);
  e.groups.forEach((g, gi) => g.forEach((i) => (groupOf[i] = gi)));
  const sizes = e.groups.map((g) => g.length);
  const shares = sharesFor(sizes, e.target);
  const r: Replay = {
    stage: "sets",
    groups: e.groups.map((g, gi) => ({ items: g, share: shares[gi] as number, roundS: g.slice(), seen: 0, heats: 0, round: 1, alive: g.length })),
    m: null,
    lastGroup: -1,
    total: sizes.reduce((a, b) => a + b, 0),
    gone,
    checkpoints: [],
    state: null,
  };
  const push = (n: number) => {
    if (r.checkpoints[r.checkpoints.length - 1] !== n) r.checkpoints.push(n);
  };
  push(r.total);
  const settled = (g: GRun) => g.seen === 0 && g.roundS.length <= g.share;

  const enterMerge = (j: number) => {
    const chunk = 2 ** Math.min(j, 30);
    const cohorts: number[][] = [];
    const cohortOf = new Int32Array(G).fill(-1);
    for (let s = 0; s < G; s += chunk) {
      const gs: number[] = [];
      for (let g = s; g < Math.min(G, s + chunk); g++) if ((r.groups[g] as GRun).alive > 0) gs.push(g);
      if (gs.length > 0) {
        gs.forEach((g) => (cohortOf[g] = cohorts.length));
        cohorts.push(gs);
      }
    }
    const members = cohorts.map((gs) => {
      const xs: number[] = [];
      for (const g of gs) for (const i of (r.groups[g] as GRun).items) if (!gone[i]) xs.push(i);
      return xs;
    });
    const offsets: number[] = [];
    let off = 0;
    for (const x of members) {
      offsets.push(off);
      off += x.length;
    }
    const rd = mergeRound(r.total, j, e.target, false);
    r.m = {
      j,
      n: r.total,
      final: rd.final,
      keep: rd.keep,
      cohorts,
      members,
      offsets,
      seen: members.map(() => 0),
      heats: members.map(() => 0),
      aliveIn: members.map((x) => x.length),
      cohortOf,
      judged: 0,
    };
  };
  const toMerge = () => {
    r.stage = "merge";
    push(r.total);
    enterMerge(1);
  };
  if (r.groups.every(settled)) toMerge();

  /** Marks `out` as gone; returns how many were. */
  const cut = (out: readonly number[]) => {
    let n = 0;
    for (const i of out) {
      const g = groupOf[i];
      if (g === undefined || g < 0 || gone[i]) continue;
      gone[i] = 1;
      (r.groups[g] as GRun).alive--;
      r.total--;
      n++;
    }
    return n;
  };

  for (const en of e.entries) {
    if (r.stage === "done") break;
    if (en.kind === "toMerge") {
      if (r.stage === "sets") toMerge();
      continue;
    }
    if (en.kind === "toFinal") {
      const m = r.m;
      if (r.stage === "merge" && m && m.judged === 0 && !m.final) {
        m.final = true;
        m.keep = Math.min(Math.max(1, e.target), m.n);
      }
      continue;
    }
    if (en.cards.length === 0) continue;
    const g0 = groupOf[en.cards[0] as number] ?? -1;
    if (g0 < 0) continue;
    if (r.stage === "sets") {
      const gr = r.groups[g0] as GRun;
      cut(en.out);
      gr.seen += en.cards.length;
      gr.heats++;
      r.lastGroup = g0;
      if (gr.seen >= gr.roundS.length) {
        gr.round++;
        gr.roundS = gr.items.filter((i) => !gone[i]);
        gr.seen = 0;
        gr.heats = 0;
        if (r.groups.every(settled)) toMerge();
      }
      continue;
    }
    const m = r.m as MRun;
    if (m.final && en.cards.length >= r.total) {
      cut(en.out);
      r.stage = "done";
      push(r.total);
      continue;
    }
    const c = m.cohortOf[g0] as number;
    if (c < 0) continue;
    m.aliveIn[c] = (m.aliveIn[c] as number) - cut(en.out);
    m.seen[c] = (m.seen[c] as number) + en.cards.length;
    m.heats[c] = (m.heats[c] as number) + 1;
    m.judged += en.cards.length;
    if (m.members.every((x, k) => (m.seen[k] as number) >= x.length)) {
      push(r.total);
      enterMerge(m.j + 1);
    }
  }
  return r;
}

function stateOf(e: Elim, r: Replay): ElimState {
  if (r.state) return r.state;
  const m = r.m;
  const stage: ElimStage = r.stage === "sets" ? "sets" : r.stage === "done" ? "done" : m?.final ? "final" : "merge";
  const alive: number[] = [];
  const groups: GroupState[] = r.groups.map((g, gi) => {
    for (const i of g.items) if (!r.gone[i]) alive.push(i);
    return {
      g: gi,
      setup: e.setups[gi] ?? -1,
      size: g.items.length,
      alive: g.alive,
      share: g.share,
      round: g.round,
      midRound: r.stage === "sets" && g.seen > 0,
      settled: r.stage !== "sets" || (g.seen === 0 && g.roundS.length <= g.share),
    };
  });
  const cohorts = stage === "final" ? [r.groups.map((_, g) => g).filter((g) => (r.groups[g] as GRun).alive > 0)] : (m?.cohorts ?? []);
  const journey = r.checkpoints.slice();
  if (journey[journey.length - 1] !== r.total) journey.push(r.total);
  r.state = {
    stage,
    alive,
    groups,
    mergeRound: r.stage === "sets" ? 0 : (m?.j ?? 0),
    cohorts,
    lastGroup: r.lastGroup,
    journey,
  };
  return r.state;
}

export function elimState(e: Elim): ElimState {
  return stateOf(e, replayOf(e));
}

/** "merge:<j>" at the start of merge round j, "final" before the final is judged, "" otherwise (the sets stage, mid-round, done). */
export function pendingBreak(e: Elim): string {
  const r = replayOf(e);
  if (r.stage !== "merge" || !r.m) return "";
  if (r.m.final) return "final";
  return r.m.judged === 0 ? `merge:${r.m.j}` : "";
}

export interface Heat {
  stage: "sets" | "merge" | "final";
  /** The group's set round, or the merge round (final: the merge round it replaces). */
  round: number;
  /** Sets: group index; merge/final: index into ElimState.cohorts (final: 0). */
  cohort: number;
  /** 1-based heat within the cohort's round. */
  index: number;
  /** Heats in the cohort's round. */
  count: number;
  /** The cards, pool order. */
  items: number[];
  /** Keep about this many of them (final: the target). */
  quota: number;
  /** The cohort's (sets) or the whole round's (merge) pictures at its start. */
  roundSize: number;
  /** …and how many it keeps in total. */
  roundKeep: number;
}

/** The balanced chunk after `seen` of `n`: its length and how many chunks the rest takes. */
function chunkOf(n: number, seen: number, heatSize: number): { len: number; chunks: number } {
  const rest = n - seen;
  const chunks = Math.max(1, Math.ceil(rest / Math.max(1, heatSize)));
  return { len: Math.ceil(rest / chunks), chunks };
}

/** The heat to judge now (null when done). `prefer` (a group in the sets stage, a cohort in a merge round) is used when it has heats left. */
export function nextHeat(e: Elim, prefer = -1): Heat | null {
  const r = replayOf(e);
  if (r.stage === "done") return null;
  if (r.stage === "sets") {
    const G = r.groups.length;
    const open = (g: number) => {
      const gr = r.groups[g];
      return !!gr && !(gr.seen === 0 && gr.roundS.length <= gr.share);
    };
    let g = -1;
    if (prefer >= 0 && open(prefer)) g = prefer;
    else if (r.lastGroup >= 0 && (r.groups[r.lastGroup] as GRun).seen > 0) g = r.lastGroup;
    else
      for (let d = 1; d <= G; d++) {
        const c = (r.lastGroup + d) % G;
        if (open(c)) {
          g = c;
          break;
        }
      }
    if (g < 0) return null;
    const gr = r.groups[g] as GRun;
    const n = gr.roundS.length;
    const k = Math.max(gr.share, Math.ceil(n / 2));
    const { len, chunks } = chunkOf(n, gr.seen, e.heatSize);
    return {
      stage: "sets",
      round: gr.round,
      cohort: g,
      index: gr.heats + 1,
      count: gr.heats + chunks,
      items: gr.roundS.slice(gr.seen, gr.seen + len),
      quota: Math.round(((gr.seen + len) * k) / n) - Math.round((gr.seen * k) / n),
      roundSize: n,
      roundKeep: k,
    };
  }
  const m = r.m as MRun;
  if (m.final) {
    const items = stateOf(e, r).alive.slice();
    return { stage: "final", round: m.j, cohort: 0, index: 1, count: 1, items, quota: Math.min(Math.max(1, e.target), items.length), roundSize: m.n, roundKeep: m.keep };
  }
  const has = (c: number) => c >= 0 && c < m.members.length && (m.seen[c] as number) < (m.members[c] as number[]).length;
  let c = has(prefer) ? prefer : -1;
  if (c < 0) c = m.members.findIndex((_, k) => has(k));
  if (c < 0) return null;
  const members = m.members[c] as number[];
  const seen = m.seen[c] as number;
  const { len, chunks } = chunkOf(members.length, seen, e.heatSize);
  const off = (m.offsets[c] as number) + seen;
  return {
    stage: "merge",
    round: m.j,
    cohort: c,
    index: (m.heats[c] as number) + 1,
    count: (m.heats[c] as number) + chunks,
    items: members.slice(seen, seen + len),
    quota: Math.round(((off + len) * m.keep) / m.n) - Math.round((off * m.keep) / m.n),
    roundSize: m.n,
    roundKeep: m.keep,
  };
}

/** "" when `kept` can be submitted for `heat`; otherwise why not, in plain words. */
export function judgeProblem(e: Elim, heat: Heat, kept: readonly number[]): string {
  const shown = new Set(heat.items);
  const keep = new Set<number>();
  for (const i of kept) {
    if (!shown.has(i)) return "Some of those pictures aren't in this heat.";
    keep.add(i);
  }
  if (heat.stage === "final") return keep.size >= 1 ? "" : "Let at least one picture through.";
  const r = replayOf(e);
  const left = heat.stage === "sets" ? (r.groups[heat.cohort]?.alive ?? 0) : (r.m?.aliveIn[heat.cohort] ?? 0);
  if (left - (heat.items.length - keep.size) < 1) return heat.stage === "sets" ? "Keep at least one picture of this set." : "Keep at least one picture of this group.";
  return "";
}

/** Appends the heat (cards = heat.items, out = the rest). After the final, done = now. Returns e unchanged on a problem. */
export function judgeHeat(e: Elim, heat: Heat, kept: readonly number[], now: number): Elim {
  if (judgeProblem(e, heat, kept) !== "") return e;
  const keep = new Set(kept);
  const entry: ElimEntry = { kind: PicksElimKind.ElimHeatKind, cards: heat.items.slice(), out: heat.items.filter((i) => !keep.has(i)), at: now };
  return { ...e, entries: [...e.entries, entry], done: heat.stage === "final" ? now : e.done };
}

/** Drops the last entry (a heat or a jump) and clears done. */
export function undoEntry(e: Elim): Elim {
  if (e.entries.length === 0) return e;
  return { ...e, entries: e.entries.slice(0, -1), done: 0 };
}

/** In the sets stage with no group mid-round. */
export function canSkipToMerge(e: Elim): boolean {
  const r = replayOf(e);
  return r.stage === "sets" && r.groups.every((g) => g.seen === 0);
}

export function skipToMerge(e: Elim, now: number): Elim {
  if (!canSkipToMerge(e)) return e;
  return { ...e, entries: [...e.entries, { kind: PicksElimKind.ElimToMerge, cards: [], out: [], at: now }] };
}

/** In the merge stage at a round's start, and that round isn't already the final. */
export function canGoToFinal(e: Elim): boolean {
  const r = replayOf(e);
  return r.stage === "merge" && !!r.m && !r.m.final && r.m.judged === 0;
}

export function goToFinal(e: Elim, now: number): Elim {
  if (!canGoToFinal(e)) return e;
  return { ...e, entries: [...e.entries, { kind: PicksElimKind.ElimToFinal, cards: [], out: [], at: now }] };
}

/** 1..alive. */
export function setTarget(e: Elim, n: number): Elim {
  const alive = Math.max(1, replayOf(e).total);
  const t = clampInt(n, 1, alive);
  return t === e.target ? e : { ...e, target: t };
}

/** MIN_HEAT..MAX_HEAT, from the next heat on. */
export function setHeatSize(e: Elim, n: number): Elim {
  const h = clampInt(n, MIN_HEAT, MAX_HEAT);
  return h === e.heatSize ? e : { ...e, heatSize: h };
}

/** The winners (everyone alive once done, else []). */
export function winners(e: Elim): number[] {
  const r = replayOf(e);
  return r.stage === "done" ? stateOf(e, r).alive.slice() : [];
}

/** winners → picked; the rest of the groups → "not this one" unless rejected; nothing else changes. Returns the items it changed. */
export function applyResult(doc: Doc, e: Elim): { doc: Doc; changed: number[] } {
  const win = winners(e);
  if (win.length === 0) return { doc, changed: [] };
  const won = new Set(win);
  const items = doc.items.slice();
  const changed: number[] = [];
  const set = (i: number, state: Doc["items"][number]["state"]) => {
    const it = items[i];
    if (!it || it.state === state) return;
    items[i] = { ...it, state };
    changed.push(i);
  };
  for (const g of e.groups)
    for (const i of g) {
      if (won.has(i)) set(i, PICKED);
      else if (items[i]?.state !== REJECTED) set(i, NOT_THIS);
    }
  if (changed.length === 0) return { doc, changed };
  changed.sort((a, b) => a - b);
  return { doc: { ...doc, items }, changed };
}
