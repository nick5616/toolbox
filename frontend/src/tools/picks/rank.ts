/**
 * "This or this?": a ranking of every picture, built by asking the user to
 * compare two at a time. Pure logic (no React, no services).
 *
 * How it asks as little as it can:
 * - **Insertion by search.** Pictures join one by one; each is placed into
 *   the ranking so far with a search, so it never meets most of the others
 *   (about log2(n) questions, not n). "About the same" ends the search at once.
 * - **The likely best first.** The order is fixed at start from what the
 *   session already knows (picked > suggested > undecided > "not this one" >
 *   rejected, then stars, focus and exposure), so the top of the ranking
 *   settles first and stopping early still leaves a useful top.
 * - **Start where similar pictures went.** The search starts where the last
 *   few pictures landed and gallops outward (1, 2, 4… places), which costs
 *   about 2·log2(miss) questions when the guess is near. When the guesses
 *   keep missing, it switches to a plain halving search.
 *
 * The document keeps only the order, the first guesses and one letter per
 * answer; `replay` rebuilds everything, so Undo drops the last letter.
 */
import { PickState, type PicksRanking } from "@/lib/api";
// logic.ts imports this file too: use its values only inside functions.
import { NOT_THIS, PICKED, SUGGESTED, mark, type Doc, type Item } from "./logic";

export const RANK_VERSION = 1;

/** What the user said about the picture being placed against a ranked one. */
export type Answer = "b" | "w" | "s";

/** A ranking with its lists never null. */
export type Rank = Omit<PicksRanking, "order" | "prior" | "ranked"> & { order: number[]; prior: number[]; ranked: number[] };

/** How many recent placements the guess and the gallop/halving choice look at. */
const LANDINGS = 5;
const MISSES = 16;

const log2 = (x: number) => Math.log(x) / Math.LN2;

export function normalizeRank(r: PicksRanking | null | undefined): Rank | null {
  if (!r) return null;
  return { ...r, order: r.order ?? [], prior: r.prior ?? [], ranked: r.ranked ?? [], answers: r.answers ?? "", exact: r.exact ?? 0 };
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

/** A new ranking of every picture: the likely best first, ties in shooting order. */
export function startRanking(items: readonly Item[], now: number, exact = 0): Rank {
  const prior = items.map(priorOf);
  const order = items.map((_, i) => i).sort((a, b) => (prior[b] as number) - (prior[a] as number) || a - b);
  return { version: RANK_VERSION, order, prior, answers: "", exact: Math.max(0, Math.min(items.length, Math.round(exact))), ranked: [], started: now };
}

/** The "exact top" offered next to ranking everything: three times the edits, at least 100. */
export function exactTopFor(target: number, total: number): number {
  return Math.min(total, Math.max(100, target * 3));
}

/**
 * About how many questions a whole ranking takes before it starts, when the
 * first guess knows nothing: log2 of each place for the exact part, then for
 * each later picture one question at the line, plus a search of the top for
 * the share that makes it in ((top / rest) · ln(total / top) of them).
 */
export function estimateQuestions(total: number, exact = 0): number {
  const top = exact > 0 ? Math.min(exact, total) : total;
  let q = 0;
  for (let k = 1; k < top; k++) q += log2(k + 1);
  const rest = total - top;
  const enter = rest > 0 ? Math.min(1, (top / rest) * Math.log(total / top)) : 0;
  return Math.round(q + rest * (1 + enter * log2(top + 1)));
}

// ---- the search ----

export interface Search {
  /** The picture being placed. */
  item: number;
  /** Where it can still go: positions lo..hi in the ranking (0 = top). */
  lo: number;
  hi: number;
  /** The ranking position it is being compared with now. */
  probe: number;
  /** "gallop" steps out from the guess; "halve" splits what's left. */
  phase: "gallop" | "halve";
  /** -1 up the ranking, 1 down, 0 before the first answer. */
  dir: -1 | 0 | 1;
  step: number;
  /** Where the search started (for the miss). */
  guess: number;
  /** Questions asked about this picture so far. */
  asked: number;
}

export interface Run {
  /** Best first. */
  ranked: number[];
  /** Index into `order` of the picture being placed (order.length = done). */
  at: number;
  search: Search | null;
  /** Where recent pictures landed, as a share of the ranking (0 top, 1 bottom). */
  landings: number[];
  /** log2(1 + miss) of recent placements. */
  misses: number[];
  /** Questions it took to place each recent picture. */
  costs: number[];
  /** Answers taken. */
  answered: number;
  /** How many top places get an exact order (0 = all). */
  exact: number;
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

/** How much of a ranking of n the search covers: the exact top, or all of it. */
const spanOf = (run: Run, n: number) => (run.exact > 0 ? Math.min(n, run.exact) : n);

/** Places search.item at pos (the span's end, below an exact top, means the very bottom) and moves to the next picture. */
function place(run: Run, order: readonly number[], s: Search, pos: number): Run {
  const n = spanOf(run, run.ranked.length);
  const ranked = run.ranked.slice();
  ranked.splice(pos >= n ? ranked.length : pos, 0, s.item);
  return begin(
    {
      ...run,
      ranked,
      at: run.at + 1,
      search: null,
      landings: push(run.landings, n === 0 ? 0 : pos / n, LANDINGS),
      misses: push(run.misses, log2(1 + Math.abs(pos - s.guess)), MISSES),
      costs: push(run.costs, s.asked, 32),
    },
    order,
  );
}

/** Starts the search for the picture at `run.at` (the first one goes in without a question). */
function begin(run: Run, order: readonly number[]): Run {
  const item = order[run.at];
  if (item === undefined) return { ...run, search: null };
  if (run.ranked.length === 0) return begin({ ...run, ranked: [item], at: run.at + 1, search: null }, order);
  const n = spanOf(run, run.ranked.length);
  const guess = guessFor(run, n);
  const gallop = gallops(run, n);
  // The first question is always at the guess (below an exact top that is
  // the line itself, so a picture that doesn't make it costs one question);
  // after that it gallops while guesses land near, else it halves.
  const full = run.exact > 0 && run.ranked.length >= run.exact;
  const first = full ? n - 1 : Math.max(0, Math.min(n - 1, guess));
  // A picture that makes a full exact top could go anywhere in it: halve.
  const s: Search = { item, lo: 0, hi: n, probe: first, phase: gallop && !full ? "gallop" : "halve", dir: 0, step: 1, guess: full ? n : guess, asked: 0 };
  return { ...run, search: s };
}

/** Takes one answer about the current question. */
export function answer(run: Run, order: readonly number[], a: Answer): Run {
  const s0 = run.search;
  if (!s0) return run;
  const k = s0.probe;
  const s: Search = { ...s0, asked: s0.asked + 1 };
  const next = { ...run, answered: run.answered + 1 };
  if (a === "s") return place(next, order, s, k + 1);
  if (a === "b") s.hi = k;
  else s.lo = k + 1;
  if (s.lo >= s.hi) return place(next, order, s, s.lo);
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
  let run = begin({ ranked: [], at: 0, search: null, landings: [], misses: [], costs: [], answered: 0, exact: r.exact ?? 0 }, r.order);
  if (r.version !== RANK_VERSION) {
    // Another version's answers can't be replayed: keep its ranking, place the rest afresh.
    const known = new Set(r.ranked);
    const at = r.order.findIndex((i) => !known.has(i));
    return begin({ ...run, ranked: r.ranked.slice(), at: at < 0 ? r.order.length : at, search: null }, r.order);
  }
  for (let k = 0; k < upTo && run.search; k++) run = answer(run, r.order, r.answers[k] as Answer);
  return run;
}

// ---- what the screen shows ----

export interface Question {
  /** The picture being placed and the ranked one it is shown with. */
  item: number;
  against: number;
  /** 1-based rank of `against`, and the ranking's size. */
  againstRank: number;
  size: number;
  /** Where it can still go (1-based ranks, inclusive). */
  from: number;
  to: number;
  /** The exact top's size when the picture may still go below it (0 when it can't). */
  below: number;
  /** Questions asked about this picture so far. */
  asked: number;
  /** How many pictures are placed, and how many there are. */
  placed: number;
  total: number;
  /** About how many questions are left for the whole ranking. */
  left: number;
}

/** Roughly how many questions placing the rest will take (recent pictures' cost, or log2 of the ranking). */
export function questionsLeft(run: Run, total: number): number {
  const s = run.search;
  const now = s ? Math.max(1, Math.ceil(log2(s.hi - s.lo + 1))) : 0;
  const after = Math.max(0, total - run.at - (s ? 1 : 0));
  const avg = run.costs.length >= 4 ? run.costs.reduce((x, y) => x + y, 0) / run.costs.length : log2(spanOf(run, run.ranked.length) + 2);
  return now + Math.round(after * Math.max(1, avg));
}

export function questionOf(run: Run, total: number): Question | null {
  const s = run.search;
  if (!s) return null;
  const against = run.ranked[s.probe];
  if (against === undefined) return null;
  return {
    item: s.item,
    against,
    againstRank: s.probe + 1,
    size: run.ranked.length,
    from: s.lo + 1,
    to: Math.min(run.ranked.length + 1, s.hi + 1),
    below: run.exact > 0 && run.exact < run.ranked.length && s.hi >= run.exact ? run.exact : 0,
    asked: s.asked,
    placed: run.at,
    total,
    left: questionsLeft(run, total),
  };
}

/** True when every picture of the order is placed. */
export function isDone(run: Run, r: Rank): boolean {
  return !run.search && run.at >= r.order.length;
}

/** The rank (1-based) of picture `i`, or 0 when it isn't ranked yet. */
export function rankOf(r: Rank | null | undefined, i: number): number {
  if (!r) return 0;
  return r.ranked.indexOf(i) + 1;
}

/**
 * Picks the top `n` of the ranking: they become picks, and ranked pictures
 * below them that were picked become "not this one". Pictures not ranked yet
 * keep their state. Returns the indexes it changed with the new document.
 */
export function pickTop(doc: Doc, n: number): { doc: Doc; changed: number[] } {
  const r = doc.rank;
  if (!r || r.ranked.length === 0) return { doc, changed: [] };
  let next = doc;
  const changed: number[] = [];
  r.ranked.forEach((i, k) => {
    const st = next.items[i]?.state;
    const want = k < n ? PICKED : st === PICKED || st === SUGGESTED ? NOT_THIS : st;
    if (st !== undefined && want !== undefined && want !== st) {
      next = mark(next, i, want);
      changed.push(i);
    }
  });
  return { doc: next, changed };
}
