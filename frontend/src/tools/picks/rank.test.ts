import { describe, expect, it } from "vitest";
import { NONE, NOT_THIS, PICKED, REJECTED, SUGGESTED, type Doc, type Group, type Item } from "./logic";
import {
  answer,
  answerRound,
  carriedFor,
  dropLastAnswer,
  poolOf,
  roundOf,
  roundOrderOK,
  roundToken,
  tokens,
  MAX_POOL,
  canSwitchSetup,
  setupProgress,
  switchSetup,
  switchToken,
  defaultEach,
  estimateQuestions,
  isDone,
  liveRank,
  pickBestOfEach,
  pickTop,
  priorOf,
  questionOf,
  questionsLeft,
  rankOf,
  replay,
  settled,
  setupGroups,
  setupRankOf,
  startRanking,
  RANK_VERSION,
  type Answer,
  type Rank,
  type Run,
} from "./rank";

function item(i: number, patch: Partial<Item> = {}): Item {
  return { path: `/p/${i}.jpg`, camera: `${i}.jpg`, state: NONE, stars: 0, note: "", setup: -1, burst: -1, focus: -1, exposure: -1, faces: [], w: 0, h: 0, ...patch };
}

function doc(items: Item[], setups: Group[] = []): Doc {
  return { version: 1, name: "S", target: 3, note: "", items, setups, bursts: [], rounds: [], analyzed: 1, signals: [], done: false };
}

const many = (n: number, patch: (i: number) => Partial<Item> = () => ({})) => Array.from({ length: n }, (_, i) => item(i, patch(i)));

/** Setups of the given sizes over consecutive pictures. */
function setupsOf(sizes: number[]): Group[] {
  let at = 0;
  return sizes.map((s, id) => {
    const items = Array.from({ length: s }, (_, k) => at + k);
    at += s;
    return { id, name: `Setup ${id + 1}`, items };
  });
}

/** A seeded shuffle (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Asked {
  rank: Rank;
  run: Run;
  asked: number;
  /** The setup of both pictures of every question, and its stage. */
  pairs: { stage: string; a: number; b: number }[];
}

/** Answers every question from a hidden true score; returns the ranking and the questions asked. */
function rankAll(r: Rank, score: (i: number) => number, same?: (a: number, b: number) => boolean): Asked {
  let run = replay(r);
  let rank = r;
  let asked = 0;
  const pairs: Asked["pairs"] = [];
  for (;;) {
    const q = questionOf(run, rank);
    if (!q) break;
    pairs.push({ stage: q.stage, a: q.item, b: q.against });
    const a: Answer = same?.(q.item, q.against) ? "s" : score(q.item) > score(q.against) ? "b" : "w";
    run = answer(run, rank, a);
    rank = { ...rank, answers: rank.answers + a, ranked: run.ranked, inGroup: run.inGroup };
    asked++;
    if (asked > 100000) throw new Error("runaway");
  }
  return { rank, run, asked, pairs };
}

const sortedBy = (xs: readonly number[], score: (i: number) => number) => xs.slice().sort((a, b) => score(b) - score(a));
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const log2fact = (n: number) => {
  let q = 0;
  for (let k = 2; k <= n; k++) q += Math.log2(k);
  return q;
};

describe("the first guess", () => {
  it("orders by decision, then stars, then quality", () => {
    expect(priorOf(item(0, { state: PICKED }))).toBeGreaterThan(priorOf(item(0, { state: SUGGESTED, stars: 5, focus: 1, exposure: 1 })));
    expect(priorOf(item(0, { state: SUGGESTED }))).toBeGreaterThan(priorOf(item(0, { stars: 5, focus: 1, exposure: 1 })));
    expect(priorOf(item(0, { stars: 1 }))).toBeGreaterThan(priorOf(item(0, { focus: 1, exposure: 1 })));
    expect(priorOf(item(0, { focus: 0.9 }))).toBeGreaterThan(priorOf(item(0, { focus: 0.2 })));
    expect(priorOf(item(0))).toBeGreaterThan(priorOf(item(0, { state: NOT_THIS, stars: 5 })));
    expect(priorOf(item(0, { state: NOT_THIS }))).toBeGreaterThan(priorOf(item(0, { state: REJECTED, stars: 5, focus: 1, exposure: 1 })));
    for (const it of [item(0, { state: PICKED, stars: 5, focus: 1, exposure: 1 }), item(0, { state: REJECTED, focus: 0, exposure: 0 })]) {
      expect(priorOf(it)).toBeGreaterThanOrEqual(0);
      expect(priorOf(it)).toBeLessThanOrEqual(10000);
    }
  });

  it("takes the setups in order, each the likely best first (ties in shooting order), and the pictures in no setup last", () => {
    const items = [item(0), item(1, { state: REJECTED }), item(2, { state: PICKED }), item(3), item(4, { stars: 2 }), item(5)];
    const r = startRanking(
      doc(items, [
        { id: 0, name: "A", items: [3, 4] },
        { id: 1, name: "B", items: [0, 1, 2] },
      ]),
      5,
    );
    expect(r.groups).toEqual([[4, 3], [2, 0, 1], [5]]);
    expect(r.order).toEqual([4, 3, 2, 0, 1, 5]);
    expect(r.inGroup).toEqual([[], [], []]);
    expect(r.version).toBe(RANK_VERSION);
    expect(r.started).toBe(5);
    expect(r.answers).toBe("");
    // No setups yet: one group of everything.
    expect(setupGroups(doc(items))).toEqual([[0, 1, 2, 3, 4, 5]]);
  });
});

describe("one group (no setups)", () => {
  it("finds the true order with no more questions than plain halving, even when the guess is useless", () => {
    const n = 300;
    const rand = rng(7);
    const truth = Array.from({ length: n }, () => rand());
    const { rank, run, asked } = rankAll(startRanking(doc(many(n)), 0), (i) => truth[i] as number);
    expect(rank.ranked).toEqual(sortedBy(range(n), (i) => truth[i] as number));
    expect(rank.inGroup[0]).toEqual(rank.ranked);
    expect(isDone(run)).toBe(true);
    let halving = 0;
    for (let k = 1; k < n; k++) halving += Math.ceil(Math.log2(k + 1));
    expect(asked).toBeLessThanOrEqual(halving * 1.15);
  });

  it("asks about one question per picture when the guess is right", () => {
    const n = 180;
    const items = many(n, (i) => ({ focus: ((i * 7919) % n) / n }));
    const { rank, asked } = rankAll(startRanking(doc(items), 0), (i) => (items[i] as Item).focus);
    expect(rank.ranked).toEqual(sortedBy(range(n), (i) => (items[i] as Item).focus));
    expect(asked).toBeLessThanOrEqual(n * 1.05);
  });

  it("orders an exact top exactly and puts everything else below it with a question or so each", () => {
    const n = 600;
    const top = 50;
    const rand = rng(21);
    const truth = Array.from({ length: n }, () => rand());
    const { rank, asked } = rankAll(startRanking(doc(many(n)), 0, top), (i) => truth[i] as number);
    const all = rank.inGroup[0] as number[];
    expect(all).toHaveLength(n);
    expect(new Set(all).size).toBe(n);
    expect(all.slice(0, top)).toEqual(sortedBy(range(n), (i) => truth[i] as number).slice(0, top));
    // Only the exact top is ranked "across" (there is nothing to merge it with).
    expect(rank.ranked).toEqual(all.slice(0, top));
    expect(asked).toBeLessThan(estimateQuestions([n]) / 2);
    expect(asked).toBeLessThan(estimateQuestions([n], top) * 1.15);
  });

  it("says when a picture may still go below the exact top", () => {
    const r = startRanking(doc(many(4)), 0, 2);
    // 0 > 1 fill the top two; 2 is worse than both, so it goes below; 3 is asked about the line.
    let run = replay(r);
    for (const a of ["w", "w"] as const) run = answer(run, r, a);
    expect(run.inGroup[0]).toEqual([0, 1, 2]);
    const q = questionOf(run, r);
    expect(q?.below).toBe(2);
    expect(q?.againstRank).toBe(2);
    run = answer(run, r, "w");
    expect(run.inGroup[0]).toEqual([0, 1, 2, 3]);
    expect(isDone(run)).toBe(true);
  });

  it("puts a picture right below one that's about the same, at once", () => {
    const r = startRanking(doc(many(4, (i) => ({ focus: 1 - i / 10 }))), 0);
    const score = (i: number) => [4, 3, 2, 3][i] as number;
    const { rank } = rankAll(r, score, (a, b) => score(a) === score(b));
    expect(rank.ranked).toEqual([0, 1, 3, 2]);
  });
});

describe("setups first, then across setups", () => {
  it("asks only within setups until every setup is ranked, then merges them into the true order", () => {
    const sizes = [12, 30, 7, 25, 1, 18];
    const n = sizes.reduce((a, b) => a + b, 0);
    const setups = setupsOf(sizes);
    const setupOf = (i: number) => setups.findIndex((s) => s.items.includes(i));
    const rand = rng(5);
    const truth = Array.from({ length: n }, () => rand());
    const r = startRanking(doc(many(n), setups), 0);
    const { rank, run, asked, pairs } = rankAll(r, (i) => truth[i] as number);
    const firstMerge = pairs.findIndex((p) => p.stage === "merge");
    expect(firstMerge).toBeGreaterThan(0);
    for (const p of pairs.slice(0, firstMerge)) expect(setupOf(p.a)).toBe(setupOf(p.b));
    for (const p of pairs.slice(firstMerge)) {
      expect(p.stage).toBe("merge");
      // A merge question never asks what the setup's own ranking settled.
      expect(setupOf(p.a)).not.toBe(setupOf(p.b));
    }
    setups.forEach((s, g) => expect(rank.inGroup[g]).toEqual(sortedBy(s.items, (i) => truth[i] as number)));
    expect(rank.ranked).toEqual(sortedBy(range(n), (i) => truth[i] as number));
    expect(isDone(run)).toBe(true);
    // Close to the least any method needs for an exact order (log2 n!).
    expect(asked).toBeLessThan(log2fact(n) * 1.25);
    expect(Math.abs(asked - estimateQuestions(sizes)) / asked).toBeLessThan(0.35);
  });

  it("with the best K of each setup exact, only those meet the other setups", () => {
    const sizes = [40, 40, 40, 40, 40];
    const k = 5;
    const n = 200;
    const setups = setupsOf(sizes);
    const rand = rng(9);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const { rank, asked } = rankAll(startRanking(doc(many(n), setups), 0, k), score);
    const tops = setups.flatMap((s) => sortedBy(s.items, score).slice(0, k));
    expect(rank.ranked).toEqual(sortedBy(tops, score));
    setups.forEach((s, g) => {
      expect(rank.inGroup[g]).toHaveLength(40);
      expect(rank.inGroup[g]?.slice(0, k)).toEqual(sortedBy(s.items, score).slice(0, k));
    });
    expect(asked).toBeLessThan(estimateQuestions(sizes) / 2);
    expect(asked).toBeLessThan(estimateQuestions(sizes, k) * 1.2);
  });

  it("describes the question: the stage, the setup, where the picture can still go, how much is left", () => {
    const setups = setupsOf([3, 2]);
    let rank = startRanking(doc(many(5), setups), 0);
    let run = replay(rank);
    const q = questionOf(run, rank);
    expect(q).toMatchObject({ item: 1, against: 0, againstRank: 1, size: 1, from: 1, to: 2, asked: 0, stage: "setups", setup: 0, setups: 2, step: 2, steps: 3, placed: 1, total: 10 });
    expect(questionsLeft(run, rank)).toBeGreaterThanOrEqual(4);
    run = answer(run, rank, "w");
    rank = { ...rank, answers: "w", ranked: run.ranked, inGroup: run.inGroup };
    expect(run.inGroup[0]).toEqual([0, 1]);
    expect(setupRankOf(rank, 1)).toEqual({ setup: 0, rank: 2, size: 3 });
    expect(setupRankOf(rank, 4)).toEqual({ setup: 1, rank: 0, size: 2 });
    expect(rankOf(rank, 1)).toBe(0);
    expect(rankOf(null, 1)).toBe(0);
    // 2 < 1, then setup 2: 4 > 3. Then the merge: setup 0 goes in free, setup 1's best is placed.
    for (const a of ["w", "w", "w"] as const) run = answer(run, rank, a);
    const m = questionOf(run, rank);
    expect(m).toMatchObject({ stage: "merge", item: 3, setup: 1, step: 1, steps: 2 });
    expect(run.ranked).toEqual([0, 1, 2]);
  });

  it("replays the same run from the letters, so undo is dropping the last one", () => {
    const n = 60;
    const rand = rng(3);
    const truth = Array.from({ length: n }, () => rand());
    const { rank } = rankAll(startRanking(doc(many(n), setupsOf([20, 15, 25])), 0), (i) => truth[i] as number);
    expect(replay(rank).ranked).toEqual(rank.ranked);
    for (const k of [10, 40, rank.answers.length - 3]) {
      const partial = replay(rank, k);
      expect(partial.answered).toBe(k);
      expect(answer(partial, rank, rank.answers[k] as Answer)).toEqual(replay(rank, k + 1));
    }
  });

  it("doesn't replay another version's answers", () => {
    const r = startRanking(doc(many(3)), 0);
    expect(isDone(replay({ ...r, version: 1, answers: "bw" }))).toBe(true);
  });
});

describe("what earlier rankings settled", () => {
  it("asks nothing when a whole ranking was carried in", () => {
    const n = 80;
    const setups = setupsOf([30, 20, 30]);
    const rand = rng(13);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const first = rankAll(startRanking(doc(many(n), setups), 0), score).rank;
    const again = startRanking(doc(many(n), setups), 0, 0, settled(first));
    const run = replay(again);
    expect(isDone(run)).toBe(true);
    expect(run.ranked).toEqual(first.ranked);
    expect(run.carried).toBeGreaterThan(n);
  });

  it("asks less with part of it, and still finds the true order", () => {
    const n = 120;
    const setups = setupsOf([40, 40, 40]);
    const rand = rng(17);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const fresh = rankAll(startRanking(doc(many(n), setups), 0), score);
    // An earlier session ranked every other picture.
    const half = sortedBy(
      range(n).filter((i) => i % 2 === 0),
      score,
    );
    const seeded = rankAll(startRanking(doc(many(n), setups), 0, 0, [half]), score);
    expect(seeded.rank.ranked).toEqual(fresh.rank.ranked);
    expect(seeded.asked).toBeLessThan(fresh.asked * 0.75);
    // It never asks about two pictures the earlier ranking ordered.
    for (const p of seeded.pairs) expect(p.a % 2 === 0 && p.b % 2 === 0).toBe(false);
  });

  it("ignores orders that contradict each other and still finishes", () => {
    const n = 30;
    const score = (i: number) => i;
    const known = [range(n), range(n).reverse()];
    const { run } = rankAll(startRanking(doc(many(n), setupsOf([15, 15])), 0, 0, known), score);
    expect(isDone(run)).toBe(true);
    expect(new Set(run.ranked).size).toBe(n);
  });

  it("lists what a ranking settled like the Go side, and carries an old version's ranking", () => {
    const r: Rank = { version: 2, order: [], prior: [], answers: "", exact: 2, started: 0, groups: [], known: [], ranked: [4, 0, 5], inGroup: [[0, 1, 2, 3], [4, 5], [6]] };
    expect(settled(r)).toEqual([
      [4, 0, 5],
      [0, 1],
      [1, 2],
      [1, 3],
      [4, 5],
    ]);
    const v1: Rank = { ...r, version: 1, ranked: [3, 1, 0], inGroup: [] };
    expect(settled(v1)).toEqual([
      [3, 1],
      [1, 0],
    ]);
    expect(settled({ ...v1, exact: 0 })).toEqual([[3, 1, 0]]);
    const d = { ...doc(many(4)), known: [[2, 3]], rank: { ...v1, prior: [0, 0, 0, 0] } };
    expect(carriedFor(d)).toEqual([
      [2, 3],
      [3, 1],
      [1, 0],
    ]);
    expect(carriedFor({ ...d, rank: startRanking(d, 0) })).toEqual([[2, 3]]);
  });
});

describe("estimates", () => {
  it("estimates the whole job before it starts", () => {
    expect(defaultEach(20, [1284])).toBe(100);
    expect(defaultEach(50, [1284])).toBe(150);
    expect(defaultEach(20, [40])).toBe(40);
    expect(
      defaultEach(
        20,
        Array.from({ length: 25 }, () => 51),
      ),
    ).toBe(5);
    expect(defaultEach(50, [10, 10, 10])).toBe(10);
    expect(estimateQuestions([1284])).toBeGreaterThan(10000);
    expect(estimateQuestions([1284], 100)).toBeLessThan(4000);
    const shoot = Array.from({ length: 25 }, () => 51);
    expect(estimateQuestions(shoot, 5)).toBeLessThan(4000);
    expect(estimateQuestions([1])).toBe(0);
  });
});

describe("pick the top", () => {
  it("picks the top n across setups; picks below become not this one; unranked pictures stay", () => {
    const d = doc([item(0, { state: PICKED }), item(1, { state: REJECTED }), item(2, { state: SUGGESTED }), item(3), item(4, { state: PICKED })]);
    d.rank = { ...startRanking(d, 0), ranked: [1, 3, 0, 2] };
    const { doc: next, changed } = pickTop(d, 2);
    expect(next.items.map((it) => it.state)).toEqual([NOT_THIS, PICKED, NOT_THIS, PICKED, PICKED]);
    expect(changed.sort()).toEqual([0, 1, 2, 3]);
    expect(pickTop(next, 2).changed).toEqual([]);
  });

  it("picks the best of each setup", () => {
    const d = doc(
      many(5, (i) => ({ state: i === 4 ? PICKED : NONE })),
      setupsOf([3, 2]),
    );
    d.rank = {
      ...startRanking(d, 0),
      inGroup: [
        [2, 0],
        [3, 4],
      ],
    };
    const { doc: next } = pickBestOfEach(d, 1);
    expect(next.items.map((it) => it.state)).toEqual([NONE, NONE, PICKED, PICKED, NOT_THIS]);
  });
});

describe("rounds (several pictures put in order at once)", () => {
  /** Answers every question from a hidden score: rounds in true order, pairs by letters. */
  function rankRounds(r: Rank, score: (i: number) => number): { rank: Rank; run: Run; rounds: number; maxCards: number } {
    let run = replay(r);
    let rank = r;
    let rounds = 0;
    let maxCards = 0;
    for (;;) {
      const q = questionOf(run, rank);
      if (!q) break;
      let token: string;
      if (q.round) {
        const order = q.round.cards.map((_, i) => i).sort((a, b) => score(q.round!.cards[b]!.item) - score(q.round!.cards[a]!.item));
        maxCards = Math.max(maxCards, order.length);
        run = answerRound(run, rank, order);
        token = roundToken(order);
      } else {
        token = score(q.item) > score(q.against) ? "b" : "w";
        run = answer(run, rank, token as Answer);
      }
      rank = { ...rank, answers: rank.answers + token, ranked: run.ranked, inGroup: run.inGroup };
      if (++rounds > 100000) throw new Error("runaway");
    }
    return { rank, run, rounds, maxCards };
  }

  it("finds the true order with fewer rounds the bigger the pool, and replays exactly", () => {
    const sizes = [40, 25, 35];
    const n = 100;
    const rand = rng(31);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const counts: number[] = [];
    for (const pool of [2, 3, 4, 5]) {
      const r = startRanking(doc(many(n), setupsOf(sizes)), 0, 0, [], pool);
      expect(poolOf(r)).toBe(pool);
      const { rank, run, rounds, maxCards } = rankRounds(r, score);
      expect(isDone(run)).toBe(true);
      expect(rank.ranked).toEqual(sortedBy(range(n), score));
      expect(maxCards).toBeLessThanOrEqual(pool);
      expect(replay(rank).ranked).toEqual(rank.ranked);
      counts.push(rounds);
    }
    expect(counts[1]!).toBeLessThan(counts[0]! * 0.8);
    expect(counts[3]!).toBeLessThan(counts[1]!);
  });

  it("keeps an exact top per setup with rounds too", () => {
    const n = 120;
    const rand = rng(41);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const setups = setupsOf([60, 60]);
    const { rank } = rankRounds(startRanking(doc(many(n), setups), 0, 5, [], 4), score);
    setups.forEach((s, g) => expect(rank.inGroup[g]?.slice(0, 5)).toEqual(sortedBy(s.items, score).slice(0, 5)));
    expect(rank.ranked).toEqual(
      sortedBy(
        setups.flatMap((s) => sortedBy(s.items, score).slice(0, 5)),
        score,
      ),
    );
  });

  it("places a big round's new pictures at once with an exact top (version 3), and still keeps the top exact", () => {
    const n = 60;
    const rand = rng(53);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const r = startRanking(doc(many(n)), 0, 20, [], 24);
    expect(r.version).toBe(3);
    const { rank, run, rounds } = rankRounds(r, score);
    expect(isDone(run)).toBe(true);
    expect(rank.inGroup[0]?.slice(0, 20)).toEqual(sortedBy(range(n), score).slice(0, 20));
    // Version 2 asked again whenever a known order met the unordered part below the top: 60 pictures took over 40 rounds.
    expect(rounds).toBeLessThan(25);
    expect(replay(rank).inGroup).toEqual(run.inGroup);
  });

  it("carries a version 2 ranking on afresh from what it settled", () => {
    const n = 30;
    const rand = rng(57);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const half = rankRounds({ ...startRanking(doc(many(n)), 0, 5, [], 4), version: 2 }, score);
    expect(liveRank(half.rank)).toBeNull();
    expect(carriedFor({ ...doc(many(n)), rank: half.rank })).toEqual(settled(half.rank));
  });

  it("keeps placing a big round's pictures when a round disagrees with a carried order", () => {
    const n = 40;
    const rand = rng(61);
    const truth = Array.from({ length: n }, () => rand());
    // Earlier sessions settled the opposite order of pictures 4 to 27 (the ones a round shows as new).
    const carried = [
      sortedBy(
        range(24).map((i) => i + 4),
        (i) => -(truth[i] as number),
      ),
    ];
    const r = startRanking(doc(many(n)), 0, 0, carried, 24);
    const { run, rounds } = rankRounds(r, (i) => truth[i] as number);
    expect(isDone(run)).toBe(true);
    expect(new Set(run.ranked).size).toBe(n);
    const plain = rankRounds(startRanking(doc(many(n)), 0, 0, [], 24), (i) => truth[i] as number);
    // Version 2 dropped everything known about a picture on a disagreement and asked again: a picture a round.
    expect(rounds).toBeLessThanOrEqual(plain.rounds + 2);
  });

  it("shows the next pictures with the first ones of a setup, and ranked ones stay in order", () => {
    const r = startRanking(doc(many(8)), 0, 0, [], 4);
    const run = replay(r);
    const q = questionOf(run, r)!;
    // Picture 0 went in free; 1 is placed against it with 2 and 3 alongside.
    expect(q.round?.cards.map((c) => c.item)).toEqual([1, 2, 3, 0]);
    expect(q.round?.free).toBe(2);
    expect(q.round?.cards.map((c) => c.rank)).toEqual([0, 0, 0, 1]);
    const rd = roundOf(run, r, 4)!;
    // Anchors out of their ranked order are refused.
    expect(roundOrderOK(rd, [3, 0, 1, 2])).toBe(true);
    expect(roundOrderOK(rd, [0, 0, 1, 2])).toBe(false);
  });

  it("changes pool mid-way and undoes a whole round", () => {
    const n = 30;
    const score = (i: number) => (i * 7) % 30;
    let r = startRanking(doc(many(n)), 0, 0, [], 3);
    let run = replay(r);
    const q = questionOf(run, r)!;
    const order = q.round!.cards.map((_, i) => i).sort((a, b) => score(q.round!.cards[b]!.item) - score(q.round!.cards[a]!.item));
    run = answerRound(run, r, order);
    r = { ...r, answers: roundToken(order) + "", pool: 0 };
    // Pairs from here on.
    const q2 = questionOf(run, r)!;
    expect(q2.round).toBeNull();
    run = answer(run, r, score(q2.item) > score(q2.against) ? "b" : "w");
    r = { ...r, answers: r.answers + (score(q2.item) > score(q2.against) ? "b" : "w") };
    expect(replay(r).ranked).toEqual(run.ranked);
    expect(tokens(r.answers)).toHaveLength(2);
    expect(dropLastAnswer("bw<201>")).toBe("bw");
    expect(dropLastAnswer("<201>s")).toBe("<201>");
    expect(tokens("b<102>w")).toEqual(["b", [1, 0, 2], "w"]);
  });

  it("allows rounds of up to 24 pictures, in base-36 tokens", () => {
    expect(MAX_POOL).toBe(24);
    expect(poolOf({ ...startRanking(doc(many(3)), 0), pool: 99 })).toBe(24);
    const order = Array.from({ length: 24 }, (_, i) => 23 - i);
    const t = roundToken(order);
    expect(t).toBe("<nmlkjihgfedcba9876543210>");
    expect(tokens(`b${t}w`)).toEqual(["b", order, "w"]);
    expect(dropLastAnswer(`b${t}`)).toBe("b");
    expect(roundToken([1, 0, 2])).toBe("<102>");
  });

  it("ranks a setup of 10 with nothing ranked in exactly one round, whose order is the setup's order", () => {
    const r = startRanking(doc(many(10)), 0, 0, [], 24);
    const run = replay(r);
    const q = questionOf(run, r)!;
    expect(q.round?.cards).toHaveLength(10);
    const score = (i: number) => (i * 7) % 10;
    const order = q.round!.cards.map((_, i) => i).sort((a, b) => score(q.round!.cards[b]!.item) - score(q.round!.cards[a]!.item));
    const next = answerRound(run, r, order);
    expect(isDone(next)).toBe(true);
    expect(next.ranked).toEqual(sortedBy(range(10), score));
    expect(next.inGroup[0]).toEqual(sortedBy(range(10), score));
    expect(replay({ ...r, answers: roundToken(order) }).ranked).toEqual(next.ranked);
  });

  it("finds the true order in a big pool with ever fewer rounds, and never promises fewer than a round per chunk", () => {
    const sizes = [60, 30];
    const n = 90;
    const rand = rng(77);
    const truth = Array.from({ length: n }, () => rand());
    const score = (i: number) => truth[i] as number;
    const counts: number[] = [];
    for (const pool of [2, 6, 8, 12, 24]) {
      const r = startRanking(doc(many(n), setupsOf(sizes)), 0, 0, [], pool);
      expect(questionsLeft(replay(r), r)).toBeGreaterThanOrEqual(Math.ceil(n / pool));
      const { rank, run, rounds, maxCards } = rankRounds(r, score);
      expect(isDone(run)).toBe(true);
      expect(rank.ranked).toEqual(sortedBy(range(n), score));
      expect(maxCards).toBeLessThanOrEqual(pool);
      expect(replay(rank).ranked).toEqual(rank.ranked);
      counts.push(rounds);
    }
    expect(counts[4]!).toBeLessThan(counts[1]!);
    expect(estimateQuestions([10], 0, 24)).toBe(1);
    expect(estimateQuestions([60, 30], 0, 24)).toBeGreaterThanOrEqual(Math.ceil(90 / 24));
  });

  it("replays to the same run when the pool changes between rounds (random answers at random pools)", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rand = rng(seed);
      const n = 20 + Math.floor(rand() * 30);
      const sizes = [Math.ceil(n / 2), Math.floor(n / 2)];
      const truth = Array.from({ length: n }, () => rand());
      let r = startRanking(doc(many(n), setupsOf(sizes)), 0, seed % 3 === 0 ? 4 : 0, [], 2);
      let run = replay(r);
      for (let step = 0; step < 400 && run.search; step++) {
        // A new pool for every question.
        r = { ...r, pool: 2 + Math.floor(rand() * 23) };
        const q = questionOf(run, r)!;
        let token: string;
        if (q.round) {
          // The truth half of the time, else a shuffle that keeps the anchors in their ranked order.
          const idx = q.round.cards.map((_, i) => i);
          const free = q.round.free;
          let order: number[];
          if (rand() < 0.5) order = idx.sort((a, b) => truth[q.round!.cards[b]!.item]! - truth[q.round!.cards[a]!.item]!);
          else {
            const anchors = idx.filter((i) => i > free);
            const movers = idx.filter((i) => i <= free).sort(() => rand() - 0.5);
            order = anchors.slice();
            for (const m of movers) order.splice(Math.floor(rand() * (order.length + 1)), 0, m);
          }
          if (!roundOrderOK(roundOf(run, r, order.length)!, order)) continue;
          run = answerRound(run, r, order);
          token = roundToken(order);
        } else {
          const t = rand() < 0.4 ? "s" : rand() < 0.5 ? "b" : "w";
          run = answer(run, r, t as Answer);
          token = t;
        }
        if (rand() < 0.1) {
          const g = Math.floor(rand() * r.groups.length);
          if (canSwitchSetup(run, r, g)) {
            run = switchSetup(run, r, g);
            token += switchToken(g);
          }
        }
        r = { ...r, answers: r.answers + token };
      }
      const again = replay({ ...r, pool: 2 + Math.floor(rand() * 23) });
      expect(again.ranked).toEqual(run.ranked);
      expect(again.inGroup).toEqual(run.inGroup);
      expect(again.g).toBe(run.g);
      expect(again.stage).toBe(run.stage);
      expect(again.search).toEqual(run.search);
      expect(again.answered).toBe(run.answered);
    }
  });
});

describe("choosing the setup to rank (switch tokens)", () => {
  const setups = setupsOf([4, 4, 4]);
  const fresh = (pool = 2) => startRanking(doc(many(12), setups), 0, 0, [], pool);

  it("parses and drops switch tokens, and agrees with Undo", () => {
    expect(switchToken(12)).toBe("@12;");
    expect(tokens("b@2;w<10>")).toEqual(["b", { setup: 2 }, "w", [1, 0]]);
    expect(dropLastAnswer("bw@12;")).toBe("bw");
    expect(dropLastAnswer("@0;")).toBe("");
    expect(dropLastAnswer("b@1;s<10>")).toBe("b@1;s");
  });

  it("moves to the setup, keeps what the current one placed, and comes back to it later", () => {
    let r = fresh();
    let run = replay(r);
    for (const a of ["b", "w"] as Answer[]) {
      run = answer(run, r, a);
      r = { ...r, answers: r.answers + a };
    }
    expect(run.g).toBe(0);
    const placed0 = run.inGroup[0]!.slice();
    expect(placed0.length).toBeGreaterThanOrEqual(2);
    expect(canSwitchSetup(run, r, 0)).toBe(false);
    expect(canSwitchSetup(run, r, 5)).toBe(false);
    r = { ...r, answers: r.answers + switchToken(2) };
    const sw = replay(r);
    expect(sw.g).toBe(2);
    expect(sw.at).toBe(1); // the first picture of an empty setup goes in free
    expect(sw.inGroup[0]).toEqual(placed0);
    expect(sw.search?.item).toBe(9);
    const prog = setupProgress(sw, r);
    expect(prog.map((p) => p.current)).toEqual([false, false, true]);
    expect(prog[0]).toMatchObject({ ranked: placed0.length, size: 4, done: false });
    // Finishing setup 2 goes on to the next unfinished setup after it, wrapping round to 0.
    let x = sw;
    let rr = r;
    while (x.g === 2 && x.search) {
      x = answer(x, rr, "w");
      rr = { ...rr, answers: rr.answers + "w" };
    }
    expect(x.stage).toBe("setups");
    expect(x.g).toBe(0);
    expect(x.at).toBe(placed0.length);
    expect(setupProgress(x, rr)[2]).toMatchObject({ ranked: 4, done: true, current: false });
    // Switching to a finished setup does nothing.
    expect(canSwitchSetup(x, rr, 2)).toBe(false);
    expect(replay({ ...rr, answers: rr.answers + switchToken(2) }).g).toBe(0);
    // Undo drops the switch like any answer.
    expect(replay({ ...r, answers: dropLastAnswer(r.answers) }).g).toBe(0);
  });

  it("starts the merge only when every setup is done, whatever order they were ranked in", () => {
    let r = fresh();
    r = { ...r, answers: switchToken(1) };
    let run = replay(r);
    for (let guard = 0; guard < 200 && run.stage === "setups"; guard++) {
      run = answer(run, r, "w");
      r = { ...r, answers: r.answers + "w" };
    }
    expect(run.stage).toBe("merge");
    expect(setupProgress(run, r).every((p) => p.done)).toBe(true);
    expect(canSwitchSetup(run, r, 0)).toBe(false);
  });
});
