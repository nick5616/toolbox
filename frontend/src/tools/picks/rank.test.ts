import { describe, expect, it } from "vitest";
import { NONE, NOT_THIS, PICKED, REJECTED, SUGGESTED, type Doc, type Item } from "./logic";
import { answer, estimateQuestions, exactTopFor, isDone, pickTop, priorOf, questionOf, questionsLeft, rankOf, replay, startRanking, RANK_VERSION, type Answer, type Rank, type Run } from "./rank";

function item(i: number, patch: Partial<Item> = {}): Item {
  return { path: `/p/${i}.jpg`, camera: `${i}.jpg`, state: NONE, stars: 0, note: "", setup: -1, burst: -1, focus: -1, exposure: -1, faces: [], w: 0, h: 0, ...patch };
}

function doc(items: Item[]): Doc {
  return { version: 1, name: "S", target: 3, note: "", items, setups: [], bursts: [], rounds: [], analyzed: 1, signals: [], done: false };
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

/** Answers every question from a hidden true score; returns the ranking and the questions asked. */
function rankAll(r: Rank, score: (i: number) => number, same?: (a: number, b: number) => boolean): { rank: Rank; run: Run; asked: number } {
  let run = replay(r);
  let rank = r;
  let asked = 0;
  while (run.search) {
    const s = run.search;
    const against = run.ranked[s.probe] as number;
    const a: Answer = same?.(s.item, against) ? "s" : score(s.item) > score(against) ? "b" : "w";
    run = answer(run, rank.order, a);
    rank = { ...rank, answers: rank.answers + a, ranked: run.ranked };
    asked++;
    if (asked > 100000) throw new Error("runaway");
  }
  return { rank, run, asked };
}

const sortedBy = (n: number, score: (i: number) => number) =>
  Array.from({ length: n }, (_, i) => i).sort((a, b) => score(b) - score(a));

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

  it("starts with the likely best, ties in shooting order", () => {
    const r = startRanking([item(0), item(1, { state: REJECTED }), item(2, { state: PICKED }), item(3)], 5);
    expect(r.order).toEqual([2, 0, 3, 1]);
    expect(r.version).toBe(RANK_VERSION);
    expect(r.started).toBe(5);
    expect(r.answers).toBe("");
  });
});

describe("ranking by asking", () => {
  it("finds the true order with no more questions than plain halving, even when the guess is useless", () => {
    const n = 300;
    const rand = rng(7);
    const truth = Array.from({ length: n }, () => rand());
    // Every picture looks the same to the first guess.
    const r = startRanking(Array.from({ length: n }, (_, i) => item(i)), 0);
    const { rank, run, asked } = rankAll(r, (i) => truth[i] as number);
    expect(rank.ranked).toEqual(sortedBy(n, (i) => truth[i] as number));
    expect(isDone(run, rank)).toBe(true);
    let halving = 0;
    for (let k = 1; k < n; k++) halving += Math.ceil(Math.log2(k + 1));
    expect(asked).toBeLessThanOrEqual(halving * 1.15);
  });

  it("asks about one question per picture when the guess is right", () => {
    // The true order follows focus exactly, and the first guess knows focus
    // (180 pictures keep their focus apart in the guess's 200 steps).
    const n = 180;
    const items = Array.from({ length: n }, (_, i) => item(i, { focus: (i * 7919) % n / n }));
    const { rank, asked } = rankAll(startRanking(items, 0), (i) => (items[i] as Item).focus);
    expect(rank.ranked).toEqual(sortedBy(n, (i) => (items[i] as Item).focus));
    expect(asked).toBeLessThanOrEqual(n * 1.05);
  });

  it("gets cheaper with a rough guess (picks and rejects are mostly right)", () => {
    const n = 1284;
    const rand = rng(11);
    const truth = Array.from({ length: n }, () => rand());
    // Picks are mostly the true top, rejects mostly the bottom, with some mistakes.
    const items = Array.from({ length: n }, (_, i) => {
      const t = (truth[i] as number) + (rand() - 0.5) * 0.3;
      return item(i, { state: t > 0.9 ? PICKED : t < 0.25 ? REJECTED : NONE });
    });
    const { rank, asked } = rankAll(startRanking(items, 0), (i) => truth[i] as number);
    expect(rank.ranked).toEqual(sortedBy(n, (i) => truth[i] as number));
    let halving = 0;
    for (let k = 1; k < n; k++) halving += Math.ceil(Math.log2(k + 1));
    expect(asked).toBeLessThan(halving);
  });

  it("orders an exact top exactly and puts everything else below it with a question or so each", () => {
    const n = 600;
    const top = 50;
    const rand = rng(21);
    const truth = Array.from({ length: n }, () => rand());
    const r = startRanking(Array.from({ length: n }, (_, i) => item(i)), 0, top);
    const { rank, asked } = rankAll(r, (i) => truth[i] as number);
    expect(rank.ranked).toHaveLength(n);
    expect(new Set(rank.ranked).size).toBe(n);
    expect(rank.ranked.slice(0, top)).toEqual(sortedBy(n, (i) => truth[i] as number).slice(0, top));
    expect(asked).toBeLessThan(estimateQuestions(n) / 2);
    expect(asked).toBeLessThan(estimateQuestions(n, top) * 1.15);
  });

  it("says when a picture may still go below the exact top", () => {
    const r = startRanking([0, 1, 2, 3].map((i) => item(i)), 0, 2);
    // 0 > 1 fill the top two; 2 is worse than both, so it goes below; 3 is asked about the line.
    let run = replay(r);
    for (const a of ["w", "w"] as const) run = answer(run, r.order, a);
    expect(run.ranked).toEqual([0, 1, 2]);
    const q = questionOf(run, 4);
    expect(q?.below).toBe(2);
    expect(q?.againstRank).toBe(2);
    run = answer(run, r.order, "w");
    expect(run.ranked).toEqual([0, 1, 2, 3]);
    expect(isDone(run, r)).toBe(true);
  });

  it("estimates the whole job before it starts", () => {
    expect(exactTopFor(20, 1284)).toBe(100);
    expect(exactTopFor(50, 1284)).toBe(150);
    expect(exactTopFor(20, 40)).toBe(40);
    expect(estimateQuestions(1284)).toBeGreaterThan(10000);
    expect(estimateQuestions(1284, 100)).toBeLessThan(4000);
    expect(estimateQuestions(1)).toBe(0);
  });

  it("puts a picture right below one that's about the same, at once", () => {
    const r = startRanking([0, 1, 2, 3].map((i) => item(i, { focus: 1 - i / 10 })), 0);
    // 0 > 1 > 2; 3 is "about the same" as 1.
    const score = (i: number) => [4, 3, 2, 3][i] as number;
    const { rank } = rankAll(r, score, (a, b) => score(a) === score(b));
    expect(rank.ranked).toEqual([0, 1, 3, 2]);
  });

  it("replays the same run from the letters, so undo is dropping the last one", () => {
    const n = 60;
    const rand = rng(3);
    const truth = Array.from({ length: n }, () => rand());
    const { rank } = rankAll(startRanking(Array.from({ length: n }, (_, i) => item(i)), 0), (i) => truth[i] as number);
    expect(replay(rank).ranked).toEqual(rank.ranked);
    const k = 40;
    const partial = replay(rank, k);
    expect(partial.answered).toBe(k);
    // Stepping forward again from the partial run gives the next run of the full replay.
    const step = answer(partial, rank.order, rank.answers[k] as Answer);
    expect(step).toEqual(replay(rank, k + 1));
  });

  it("describes the question: who's compared, where the picture can still go, how much is left", () => {
    const items = [0, 1, 2, 3, 4].map((i) => item(i));
    let rank = startRanking(items, 0);
    let run = replay(rank);
    // The first picture goes in without a question; the second is shown with it.
    const q = questionOf(run, 5);
    expect(q).toMatchObject({ item: 1, against: 0, againstRank: 1, size: 1, from: 1, to: 2, asked: 0, placed: 1, total: 5 });
    expect(questionsLeft(run, 5)).toBeGreaterThanOrEqual(4);
    run = answer(run, rank.order, "w");
    rank = { ...rank, answers: "w", ranked: run.ranked };
    expect(run.ranked).toEqual([0, 1]);
    expect(rankOf(rank, 1)).toBe(2);
    expect(rankOf(rank, 4)).toBe(0);
    expect(rankOf(null, 1)).toBe(0);
  });

  it("keeps another version's ranking and places the rest afresh", () => {
    const rank: Rank = { version: 99, order: [0, 1, 2], prior: [0, 0, 0], answers: "bw", exact: 0, ranked: [1, 0], started: 0 };
    const run = replay(rank);
    expect(run.ranked).toEqual([1, 0]);
    expect(run.search?.item).toBe(2);
  });
});

describe("pick the top", () => {
  it("picks the top n; picks below become not this one; unranked pictures stay", () => {
    const d = doc([item(0, { state: PICKED }), item(1, { state: REJECTED }), item(2, { state: SUGGESTED }), item(3), item(4, { state: PICKED })]);
    d.rank = { version: 1, order: [0, 1, 2, 3, 4], prior: [0, 0, 0, 0, 0], answers: "", exact: 0, ranked: [1, 3, 0, 2], started: 0 };
    const { doc: next, changed } = pickTop(d, 2);
    expect(next.items.map((it) => it.state)).toEqual([NOT_THIS, PICKED, NOT_THIS, PICKED, PICKED]);
    expect(changed.sort()).toEqual([0, 1, 2, 3]);
    expect(pickTop(next, 2).changed).toEqual([]);
  });
});
