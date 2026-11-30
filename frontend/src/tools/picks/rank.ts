/**
 * "This or this?": a ranking of every picture, built by asking the user to
 * compare two at a time. Pure logic (no React, no services).
 *
 * Two stages:
 * 1. **Within setups.** Each setup is ranked on its own, so pictures first
 *    compete with the ones they were shot with (the same light, pose and
 *    framing). With `exact` set, only each setup's top `exact` get an exact
 *    order; the rest of the setup goes below them after one question.
 * 2. **Across setups.** The setups' rankings (their exact tops) are merged:
 *    setup by setup, each picture is searched for only below the picture its
 *    own setup ranked above it, so the setups' orders are never asked again.
 *
 * How it asks as little as it can:
 * - **Insertion by search.** Pictures join one by one; each is placed into
 *   the ranking so far with a search, so it never meets most of the others
 *   (about log2(n) questions, not n). "About the same" ends the search at once.
 * - **The likely best first.** Within a setup the order is fixed at start
 *   from what the session already knows (picked > suggested > undecided >
 *   "not this one" > rejected, then stars, focus and exposure), so the top
 *   settles first and stopping early still leaves a useful top.
 * - **Start where similar pictures went.** Within a setup the search starts
 *   where the last few pictures landed and gallops outward (1, 2, 4…
 *   places); when the guesses keep missing it halves instead.
 * - **What earlier sessions settled.** `known` holds orders carried from
 *   earlier rankings of the same pictures (best first). A picture's place is
 *   narrowed by every ranked picture it is known to beat or lose to, and it
 *   goes in without a question when that settles it.
 *
 * The document keeps only the setups, the order, the first guesses, the
 * carried orders and one letter per answer; `replay` rebuilds everything, so
 * Undo drops the last letter.
 */
import { PickState, type PicksRanking } from "@/lib/api";
// logic.ts imports this file too: use its values only inside functions.
import { NOT_THIS, PICKED, SUGGESTED, mark, type Doc, type Item } from "./logic";

export const RANK_VERSION = 2;

/** What the user said about the picture being placed against a ranked one. */
export type Answer = "b" | "w" | "s";

/** A ranking with its lists never null. */
export type Rank = Omit<PicksRanking, "order" | "prior" | "ranked" | "groups" | "inGroup" | "known"> & {
  order: number[];
  prior: number[];
  ranked: number[];
  groups: number[][];
  inGroup: number[][];
  known: number[][];
};

/** How many recent placements the guess and the gallop/halving choice look at. */
const LANDINGS = 5;
const MISSES = 16;

const log2 = (x: number) => Math.log(x) / Math.LN2;

const lists = (xs: readonly (readonly number[] | null)[] | null | undefined): number[][] => (xs ?? []).map((x) => (x ?? []) as number[]);

export function normalizeRank(r: PicksRanking | null | undefined): Rank | null {
  if (!r) return null;
  return {
    ...r,
    order: r.order ?? [],
    prior: r.prior ?? [],
    ranked: r.ranked ?? [],
    answers: r.answers ?? "",
    exact: r.exact ?? 0,
    groups: lists(r.groups),
    inGroup: lists(r.inGroup),
    known: lists(r.known),
  };
}

/** The ranking this version can carry on (an older one only lends what it settled to a new one). */
export function liveRank(r: Rank | null | undefined): Rank | null {
  return r && r.version === RANK_VERSION ? r : null;
}

// ---- the first guess ----

const TIER: Record<string, number> = { [PickState.StatePicked]: 4, [PickState.StateSuggested]: 3, [PickState.StateNotThis]: 1, [PickState.StateRejected]: 0 };

/** 0..10000: the decision tier, then stars, then focus and exposure (unknown counts as middling). */
export function priorOf(it: Item): number {
  const tier = TIER[it.state] ?? 2;
  const q = (v: number) => (v >= 0 ? Math.min(1, v) : 0.5);
  // A star outweighs any sharpness or exposure (stars step 300, quality at most 299; a tier is 2000).
  return Math.round(tier * 2000 + Math.min(5, Math.max(0, it.stars)) * 300 + q(it.focus) * 200 + q(it.exposure) * 99);
}

/**
 * The setups as the ranking takes them: each setup's pictures, then the
 * pictures in no setup together. Before the analysis there are no setups, so
 * everything is one group.
 */
export function setupGroups(doc: Pick<Doc, "items" | "setups">): number[][] {
  const n = doc.items.length;
  const seen = new Uint8Array(n);
  const out: number[][] = [];
  for (const g of doc.setups) {
    const xs: number[] = [];
    for (const i of g.items) {
      if (i >= 0 && i < n && !seen[i]) {
        seen[i] = 1;
        xs.push(i);
      }
    }
    if (xs.length > 0) out.push(xs);
  }
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (!seen[i]) rest.push(i);
  if (rest.length > 0) out.push(rest);
  return out;
}

/**
 * A new ranking: every setup's pictures, the likely best first (ties in
 * shooting order). `exact` is how many top places of each setup get an exact
 * order (0 = all); `known` are orders settled before (best first).
 */
export function startRanking(doc: Pick<Doc, "items" | "setups">, now: number, exact = 0, known: readonly (readonly number[])[] = []): Rank {
  const prior = doc.items.map(priorOf);
  const groups = setupGroups(doc).map((g) => g.slice().sort((a, b) => (prior[b] as number) - (prior[a] as number) || a - b));
  const largest = groups.reduce((m, g) => Math.max(m, g.length), 0);
  const k = Math.max(0, Math.round(exact));
  return {
    version: RANK_VERSION,
    order: groups.flat(),
    prior,
    answers: "",
    exact: k >= largest ? 0 : k,
    ranked: [],
    started: now,
    groups,
    inGroup: groups.map(() => []),
    known: known.filter((c) => c.length >= 2).map((c) => c.slice()),
  };
}

/** What a ranking settled, as orders best first (mirrors Ranking.Chains in modules/picks/document.go). */
export function settled(r: Rank): number[][] {
  const out: number[][] = [];
  const add = (c: readonly number[]) => {
    if (c.length >= 2) out.push(c.slice());
  };
  const list = (xs: readonly number[]) => {
    const k = r.exact > 0 && r.exact < xs.length ? r.exact : xs.length;
    add(xs.slice(0, k));
    const line = xs[k - 1];
    if (line !== undefined) for (const y of xs.slice(k)) add([line, y]);
  };
  if (r.version < 2) {
    list(r.ranked);
    return out;
  }
  add(r.ranked);
  for (const g of r.inGroup) list(g);
  return out;
}

/** The orders a new ranking of the document starts from: carried from earlier sessions, plus an old ranking's answers. */
export function carriedFor(doc: Pick<Doc, "known" | "rank" | "items">): number[][] {
  const old = doc.rank && doc.rank.version !== RANK_VERSION && doc.rank.prior.length === doc.items.length ? settled(doc.rank) : [];
  return [...(doc.known ?? []), ...old];
}

/** How many pictures the carried orders name. */
export function carriedCount(known: readonly (readonly number[])[]): number {
  const s = new Set<number>();
  for (const c of known) for (const i of c) s.add(i);
  return s.size;
}

// ---- estimates ----

/** How many of a setup of `size` meet the other setups. */
const topSize = (size: number, exact: number) => (exact > 0 ? Math.min(size, exact) : size);

/** The places-each-setup choice offered next to ranking everything: enough for three times the edits, at least 5 (one group: at least 100). */
export function defaultEach(target: number, sizes: readonly number[]): number {
  const total = sizes.reduce((a, b) => a + b, 0);
  const largest = sizes.reduce((m, s) => Math.max(m, s), 0);
  if (sizes.length <= 1) return Math.min(total, Math.max(100, target * 3));
  return Math.min(largest, Math.max(5, Math.ceil((target * 3) / sizes.length)));
}

/** About how many questions ranking one list of `total` takes (an exact top of `exact`, 0 = all). */
function estimateOne(total: number, exact: number): number {
  const top = exact > 0 ? Math.min(exact, total) : total;
  let q = 0;
  for (let k = 1; k < top; k++) q += log2(k + 1);
  const rest = total - top;
  const enter = rest > 0 ? Math.min(1, (top / rest) * Math.log(total / top)) : 0;
  return q + rest * (1 + enter * log2(top + 1));
}

/** About how many questions merging sorted lists of these sizes takes (each searched for below its predecessor). */
function estimateMerge(tops: readonly number[]): number {
  const xs = tops.filter((t) => t > 0);
  let merged = xs[0] ?? 0;
  let q = 0;
  for (const t of xs.slice(1)) {
    q += t * (1 + log2(merged / t + 1));
    merged += t;
  }
  return q;
}

/**
 * About how many questions a whole ranking takes before it starts, when the
 * first guess knows nothing: each setup (`exact` places each, 0 = all), then
 * the setups' tops against each other.
 */
export function estimateQuestions(sizes: readonly number[], exact = 0): number {
  let q = 0;
  for (const s of sizes) q += estimateOne(s, exact);
  if (sizes.length > 1) q += estimateMerge(sizes.map((s) => topSize(s, exact)));
  return Math.round(q);
}

// ---- carried orders ----

interface KnownIndex {
  chains: readonly (readonly number[])[];
  /** Per picture: (chain, place in it) for every carried order naming it. */
  at: Map<number, [number, number][]>;
}

const knownCache = new WeakMap<object, KnownIndex>();

function knownIndex(known: readonly (readonly number[])[]): KnownIndex {
  const hit = knownCache.get(known);
  if (hit) return hit;
  const at = new Map<number, [number, number][]>();
  known.forEach((c, ci) =>
    c.forEach((i, p) => {
      const xs = at.get(i);
      if (xs) xs.push([ci, p]);
      else at.set(i, [[ci, p]]);
    }),
  );
  const ix = { chains: known, at };
  knownCache.set(known, ix);
  return ix;
}

/**
 * Narrows lo..hi (positions in `target`, hi = n means "at the end of the
 * span") by the ranked pictures `item` is known to beat or lose to. A
 * contradiction (two sessions that disagree) keeps lo..hi as it was.
 */
function knownBounds(kx: KnownIndex, item: number, target: readonly number[], n: number, lo0: number, hi0: number): { lo: number; hi: number; used: boolean } {
  const mem = kx.at.get(item);
  if (!mem || target.length === 0) return { lo: lo0, hi: hi0, used: false };
  const pos = new Map<number, number>();
  target.forEach((x, k) => pos.set(x, k));
  let lo = lo0;
  let hi = hi0;
  let used = false;
  for (const [ci, p] of mem) {
    const c = kx.chains[ci] as readonly number[];
    for (let q = 0; q < c.length; q++) {
      if (q === p) continue;
      const k = pos.get(c[q] as number);
      if (k === undefined) continue;
      used = true;
      if (q < p) lo = Math.max(lo, k + 1);
      else hi = Math.min(hi, k);
    }
  }
  if (lo > hi) return { lo: lo0, hi: hi0, used: false };
  // Below a picture that is itself below the exact top: below the top too.
  return { lo: Math.min(lo, n), hi, used };
}

// ---- the search ----

export interface Search {
  /** The picture being placed. */
  item: number;
  /** Where it can still go: positions lo..hi in the list it joins (0 = top). */
  lo: number;
  hi: number;
  /** The position it is being compared with now. */
  probe: number;
  /** "gallop" steps out from the guess; "halve" splits what's left; "block" (merging) steps down `step` places at a time, then halves. */
  phase: "gallop" | "halve" | "block";
  /** -1 up the ranking, 1 down, 0 before the first answer. */
  dir: -1 | 0 | 1;
  step: number;
  /** Where the search started (for the miss). */
  guess: number;
  /** Questions asked about this picture so far. */
  asked: number;
}

export type Stage = "setups" | "merge" | "done";

export interface Run {
  /** "setups": ranking setup `g`; "merge": merging setup `merge[g]`'s top into `ranked`. */
  stage: Stage;
  g: number;
  /** Index into the current list (the setup's pictures, or its top) of the picture being placed. */
  at: number;
  /** Each setup's ranking, best first. */
  inGroup: number[][];
  /** The ranking across setups, best first. */
  ranked: number[];
  /** The setups in the order they are merged (set when the merge starts). */
  merge: number[];
  /** Merge: the first place the setup's next picture can take (below its predecessor). */
  floor: number;
  search: Search | null;
  /** Where recent pictures landed, as a share of the ranking (0 top, 1 bottom). */
  landings: number[];
  /** log2(1 + miss) of recent placements. */
  misses: number[];
  /** Questions it took to place each recent picture that needed any. */
  costs: number[];
  /** Answers taken. */
  answered: number;
  /** How many top places of each setup get an exact order (0 = all). */
  exact: number;
  /** Pictures placed (both stages), and those placed by carried orders without a question. */
  placed: number;
  carried: number;
}

const median = (xs: readonly number[]) => {
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** Where the search for the next picture starts: where the last few landed (the bottom at first). */
function guessFor(run: Run, n: number): number {
  if (run.landings.length === 0) return n;
  return Math.max(0, Math.min(n, Math.round(median(run.landings) * n)));
}

/** Galloping pays while the guesses land near (≈ 1 + 2·log2(miss) questions vs log2(n)). */
function gallops(run: Run, n: number): boolean {
  if (run.misses.length === 0) return true;
  const mean = run.misses.reduce((a, b) => a + b, 0) / run.misses.length;
  return 1 + 2 * mean < log2(n + 1);
}

const push = (xs: readonly number[], x: number, max: number) => [...xs.slice(-(max - 1)), x];

/** A setup's pictures that meet the other setups: its exact top (all of it when every place is exact). */
function topOf(run: Run, g: number): readonly number[] {
  const xs = run.inGroup[g] ?? [];
  return run.exact > 0 ? xs.slice(0, run.exact) : xs;
}

/** The pictures the current step places, in order. */
function listOf(run: Run, r: Rank): readonly number[] {
  if (run.stage === "setups") return r.groups[run.g] ?? [];
  if (run.stage === "merge") return topOf(run, run.merge[run.g] as number);
  return [];
}

/** The list the current picture joins. */
function targetOf(run: Run): readonly number[] {
  return run.stage === "setups" ? (run.inGroup[run.g] ?? []) : run.ranked;
}

/** How much of a list of n the search covers: a setup's exact top, or all of it. */
function spanOf(run: Run, n: number): number {
  return run.stage === "setups" && run.exact > 0 ? Math.min(n, run.exact) : n;
}

/** The setups in the order they are merged: the one with the likeliest best first. */
function mergeOrder(run: Run, r: Rank): number[] {
  const head = (g: number) => r.prior[run.inGroup[g]?.[0] as number] ?? 0;
  return run.inGroup
    .map((xs, g) => (xs.length > 0 ? g : -1))
    .filter((g) => g >= 0)
    .sort((a, b) => head(b) - head(a) || a - b);
}

/** Moves on to the next setup, the merge, or the end. */
function advance(run: Run, r: Rank): Run {
  if (run.stage === "setups") {
    if (run.g + 1 < r.groups.length) return { ...run, g: run.g + 1, at: 0, landings: [] };
    return { ...run, stage: "merge", merge: mergeOrder(run, r), g: 0, at: 0, floor: 0, landings: [] };
  }
  if (run.stage === "merge" && run.g + 1 < run.merge.length) return { ...run, g: run.g + 1, at: 0, floor: 0 };
  return { ...run, stage: "done", search: null };
}

/** Places `item` at pos of the current list (the span's end, below an exact top, means the very bottom). */
function place(run: Run, item: number, pos: number, s: Search | null, carried: boolean): Run {
  const target = targetOf(run);
  const n = spanOf(run, target.length);
  const list = target.slice();
  const at = pos >= n ? list.length : pos;
  list.splice(at, 0, item);
  const next: Run = { ...run, at: run.at + 1, search: null, placed: run.placed + 1, carried: run.carried + (carried ? 1 : 0) };
  if (run.stage === "setups") {
    next.inGroup = run.inGroup.slice();
    next.inGroup[run.g] = list;
  } else {
    next.ranked = list;
    next.floor = at + 1;
  }
  if (s) {
    next.landings = push(run.landings, n === 0 ? 0 : pos / n, LANDINGS);
    next.misses = push(run.misses, log2(1 + Math.abs(pos - s.guess)), MISSES);
    next.costs = push(run.costs, s.asked, 32);
  }
  return next;
}

/** Starts the search for the next picture that needs a question (placing the ones that don't). */
function begin(start: Run, r: Rank): Run {
  let run = start;
  const kx = knownIndex(r.known);
  for (;;) {
    if (run.stage === "done") return run;
    const list = listOf(run, r);
    const item = list[run.at];
    if (item === undefined) {
      run = advance(run, r);
      continue;
    }
    const target = targetOf(run);
    const n = spanOf(run, target.length);
    const lo0 = run.stage === "merge" ? Math.min(run.floor, n) : 0;
    const { lo, hi, used } = knownBounds(kx, item, target, n, lo0, n);
    if (lo >= hi) {
      // Nothing to ask: the first picture of a list, the rest of a setup's
      // top below its predecessor at the end, or settled by carried orders.
      run = place(run, item, lo, null, used);
      continue;
    }
    if (run.stage === "merge") {
      // Merging t sorted pictures into the part below the setup's previous
      // one (Hwang and Lin): step down blocks of about (places / t), then
      // halve the block it lands in; about t·(1 + log2(places / t)) questions.
      const t = list.length - run.at;
      const step = 2 ** Math.max(0, Math.floor(log2((hi - lo) / t)));
      const probe = Math.min(hi - 1, lo - 1 + step);
      return { ...run, search: { item, lo, hi, probe, phase: "block", dir: 0, step, guess: probe, asked: 0 } };
    }
    // The first question is at the guess; below a full exact top (when the
    // picture can still go below it) it is the line itself, so a picture
    // that doesn't make it costs one question.
    const canBelow = run.exact > 0 && target.length >= run.exact && hi === n;
    const g = guessFor(run, n);
    const guess = canBelow ? n : Math.max(lo, Math.min(hi, g));
    const probe = canBelow ? n - 1 : Math.max(lo, Math.min(hi - 1, g));
    const phase = gallops(run, hi - lo) && !canBelow ? "gallop" : "halve";
    return { ...run, search: { item, lo, hi, probe, phase, dir: 0, step: 1, guess, asked: 0 } };
  }
}

/** Takes one answer about the current question. */
export function answer(run: Run, r: Rank, a: Answer): Run {
  const s0 = run.search;
  if (!s0) return run;
  const k = s0.probe;
  const s: Search = { ...s0, asked: s0.asked + 1 };
  const next = { ...run, answered: run.answered + 1 };
  if (a === "s") return begin(place(next, s.item, k + 1, s, false), r);
  if (a === "b") s.hi = k;
  else s.lo = k + 1;
  if (s.lo >= s.hi) return begin(place(next, s.item, s.lo, s, false), r);
  if (s.phase === "block") {
    if (a === "w") {
      s.probe = Math.min(s.hi - 1, s.lo - 1 + s.step);
      return { ...next, search: s };
    }
    s.phase = "halve";
  }
  if (s.phase === "gallop") {
    const dir = a === "b" ? -1 : 1;
    if (s.dir === 0 || s.dir === dir) {
      s.step = s.dir === 0 ? 1 : s.step * 2;
      s.dir = dir;
      s.probe = dir < 0 ? Math.max(s.lo, s.hi - s.step) : Math.min(s.hi - 1, s.lo - 1 + s.step);
      return { ...next, search: s };
    }
    s.phase = "halve";
  }
  s.probe = (s.lo + s.hi) >> 1;
  return { ...next, search: s };
}

/** Rebuilds the run from a ranking's answers (all of them, or the first `upTo`). */
export function replay(r: Rank, upTo = r.answers.length): Run {
  const start: Run = {
    stage: r.version === RANK_VERSION ? "setups" : "done",
    g: 0,
    at: 0,
    inGroup: r.groups.map(() => []),
    ranked: [],
    merge: [],
    floor: 0,
    search: null,
    landings: [],
    misses: [],
    costs: [],
    answered: 0,
    exact: r.exact ?? 0,
    placed: 0,
    carried: 0,
  };
  let run = begin(start, r);
  for (let k = 0; k < upTo && run.search; k++) run = answer(run, r, r.answers[k] as Answer);
  return run;
}

// ---- what the screen shows ----

/** How many pictures the merge places (each setup's top). */
export function mergeTotal(r: Rank): number {
  return r.groups.reduce((t, g) => t + topSize(g.length, r.exact), 0);
}

export interface Question {
  /** The picture being placed and the ranked one it is shown with. */
  item: number;
  against: number;
  /** 1-based rank of `against` in the list being built, and that list's size. */
  againstRank: number;
  size: number;
  /** Where it can still go (1-based ranks, inclusive). */
  from: number;
  to: number;
  /** The setup's exact top when the picture may still go below it (0 when it can't). */
  below: number;
  /** Questions asked about this picture so far. */
  asked: number;
  /** "setups": ranking within setup `setup`; "merge": across setups (`setup` is the picture's own). */
  stage: "setups" | "merge";
  setup: number;
  setups: number;
  /** The picture's place in this step (1-based) and the step's size. */
  step: number;
  steps: number;
  /** How many pictures are placed (both stages), and how many placings there are. */
  placed: number;
  total: number;
  /** About how many questions are left for the whole ranking. */
  left: number;
}

/** Roughly how many questions placing the rest will take. */
export function questionsLeft(run: Run, r: Rank): number {
  if (run.stage === "done") return 0;
  const s = run.search;
  const now = s ? Math.max(1, Math.ceil(log2(s.hi - s.lo + 1))) : 0;
  const recent = run.costs.length >= 4 ? run.costs.reduce((x, y) => x + y, 0) / run.costs.length : 0;
  const list = listOf(run, r);
  const after = Math.max(0, list.length - run.at - (s ? 1 : 0));
  if (run.stage === "setups") {
    const avg = recent || log2(spanOf(run, targetOf(run).length) + 2);
    let q = now + after * Math.max(1, avg);
    for (let j = run.g + 1; j < r.groups.length; j++) q += estimateOne((r.groups[j] as number[]).length, r.exact);
    // Every picture of a setup is placed in it, so the merge's lists are each setup's top.
    if (r.groups.length > 1) q += estimateMerge(r.groups.map((g) => topSize(g.length, r.exact)));
    return Math.round(q);
  }
  const later = run.merge.slice(run.g + 1).reduce((t, g) => t + topOf(run, g).length, 0);
  const avg = recent || log2(run.ranked.length + 2);
  return Math.round(now + (after + later) * Math.max(1, avg));
}

export function questionOf(run: Run, r: Rank): Question | null {
  const s = run.search;
  if (!s || run.stage === "done") return null;
  const target = targetOf(run);
  const against = target[s.probe];
  if (against === undefined) return null;
  const merge = run.stage === "merge";
  const setup = merge ? (run.merge[run.g] as number) : run.g;
  const exact = run.exact;
  return {
    item: s.item,
    against,
    againstRank: s.probe + 1,
    size: target.length,
    from: s.lo + 1,
    to: Math.min(target.length + 1, s.hi + 1),
    below: !merge && exact > 0 && exact < target.length && s.hi >= exact ? exact : 0,
    asked: s.asked,
    stage: merge ? "merge" : "setups",
    setup,
    setups: r.groups.length,
    step: run.at + 1,
    steps: listOf(run, r).length,
    placed: run.placed,
    total: r.order.length + mergeTotal(r),
    left: questionsLeft(run, r),
  };
}

/** True when every setup is ranked and merged. */
export function isDone(run: Run): boolean {
  return run.stage === "done";
}

/** The rank (1-based) of picture `i` across setups, or 0 when it isn't ranked there yet. */
export function rankOf(r: Rank | null | undefined, i: number): number {
  if (!r) return 0;
  return r.ranked.indexOf(i) + 1;
}

/** Picture `i`'s setup (index into r.groups), its 1-based rank in it (0 = not yet) and the setup's size; null when it isn't in the ranking. */
export function setupRankOf(r: Rank | null | undefined, i: number): { setup: number; rank: number; size: number } | null {
  if (!r) return null;
  const g = r.groups.findIndex((xs) => xs.includes(i));
  if (g < 0) return null;
  return { setup: g, rank: (r.inGroup[g] ?? []).indexOf(i) + 1, size: (r.groups[g] as number[]).length };
}

/** The setup's name for a ranking group: the session's setup holding its pictures, else "Not in a setup". */
export function groupName(doc: Pick<Doc, "setups">, r: Rank, g: number): string {
  const first = r.groups[g]?.[0];
  if (first === undefined) return `Setup ${g + 1}`;
  const s = doc.setups.find((x) => x.items.includes(first));
  if (s) return s.name || `Setup ${g + 1}`;
  return r.groups.length === 1 ? "All pictures" : "Not in a setup";
}

/**
 * Picks the top `n` of the ranking across setups: they become picks, and
 * ranked pictures below them that were picked become "not this one".
 * Pictures not ranked yet keep their state. Returns the indexes it changed
 * with the new document.
 */
export function pickTop(doc: Doc, n: number): { doc: Doc; changed: number[] } {
  const r = liveRank(doc.rank);
  if (!r || r.ranked.length === 0) return { doc, changed: [] };
  return markRanked(doc, [r.ranked], n);
}

/** Picks the best `k` of every ranked setup the same way (each setup's ranking). */
export function pickBestOfEach(doc: Doc, k = 1): { doc: Doc; changed: number[] } {
  const r = liveRank(doc.rank);
  if (!r) return { doc, changed: [] };
  return markRanked(doc, r.inGroup, k);
}

function markRanked(doc: Doc, rankings: readonly (readonly number[])[], n: number): { doc: Doc; changed: number[] } {
  let next = doc;
  const changed: number[] = [];
  for (const list of rankings) {
    list.forEach((i, k) => {
      const st = next.items[i]?.state;
      const want = k < n ? PICKED : st === PICKED || st === SUGGESTED ? NOT_THIS : st;
      if (st !== undefined && want !== undefined && want !== st) {
        next = mark(next, i, want);
        changed.push(i);
      }
    });
  }
  return { doc: next, changed };
}
