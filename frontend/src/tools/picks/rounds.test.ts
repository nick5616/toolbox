import { describe, expect, it } from "vitest";
import type { PicksFunnelEvent } from "@/lib/api";
import vectors from "../../../../core/testdata/picks-rounds.json";
import { flatDoc } from "./fixtures";
import type { Doc } from "./logic";
import { justify, MAX_ROWS, rowHeightFor, totalHeight } from "./wall/layout";
import {
  aspectOf,
  defaultRows,
  fitLayout,
  fitRows,
  normRot,
  redoVote,
  replayRounds,
  rotateItems,
  rotOf,
  roundItems,
  starredBy,
  setsOf,
  defaultCap1,
  startFunnel,
  nextBatch,
  undoVote,
  vote,
  voteMany,
  type RoundNo,
  type Vote,
} from "./rounds";

interface Vec {
  name: string;
  items: number;
  cap1: number;
  cap4: number;
  setups: { id: number; name: string; items: number[] }[] | null;
  chunks: boolean;
  events: PicksFunnelEvent[] | null;
  want: {
    liked1: number[];
    good2: number[];
    survives: number[];
    picked: number[];
    count1: number;
    count2: number;
    count3: number;
    count4: number;
    sets: { key: number; name: string; items: number[] }[];
    super: (number[] | null)[];
  };
}

function docFor(v: Vec): Doc {
  const d = flatDoc(v.items, v.cap4);
  d.setups = v.setups ?? [];
  d.funnel = { version: 3, started: 0, cap1: v.cap1, cap4: v.cap4, round: 1, reached: 1, seen1: -1, visited2: [], visited3: [], events: v.events ?? [], finished: 0 };
  return d;
}

const idx = (b: boolean[]) => b.flatMap((x, i) => (x ? [i] : []));

describe("shared vectors", () => {
  for (const v of vectors as Vec[]) {
    it(v.name, () => {
      const d = docFor(v);
      const st = replayRounds(d);
      expect(idx(st.liked1)).toEqual(v.want.liked1);
      expect(idx(st.good2)).toEqual(v.want.good2);
      expect(idx(st.survives)).toEqual(v.want.survives);
      expect(idx(st.picked)).toEqual(v.want.picked);
      expect([st.count1, st.count2, st.count3, st.count4]).toEqual([v.want.count1, v.want.count2, v.want.count3, v.want.count4]);
      expect(setsOf(d, v.chunks)).toEqual(v.want.sets);
      expect(st.stars.map(idx)).toEqual(v.want.super.map((x) => x ?? []));
    });
  }
});

describe("super likes", () => {
  const liked = () => {
    let d = startFunnel(flatDoc(6), 0);
    d = voteMany(d, 1, [0, 1, 2], 1, 1, 1).doc;
    return d;
  };

  it("a super like is a like with a star; again on a like only adds the star", () => {
    let d = startFunnel(flatDoc(4), 0);
    d = vote(d, 1, 0, 1, 1, true) as Doc;
    let st = replayRounds(d);
    expect([st.v1[0], st.count1, st.stars[0][0]]).toEqual([1, 1, true]);
    expect(d.funnel?.events.at(-1)?.s).toBe(1);
    expect(vote(d, 1, 0, 1, 2, true)).toBeNull(); // no change
    d = vote(d, 1, 0, 1, 3) as Doc; // a plain like takes the star off
    st = replayRounds(d);
    expect([st.count1, st.stars[0][0]]).toEqual([1, false]);
    d = vote(d, 1, 0, 1, 4, true) as Doc;
    expect(replayRounds(d).stars[0][0]).toBe(true);
    expect(d.funnel?.events.filter((e) => e.r === 1 && e.v === 1).length).toBe(3);
  });

  it("the star shows from its round on, and Ctrl+Z takes it back", () => {
    let d = liked();
    d = vote(d, 2, 1, 1, 5, true) as Doc;
    const st = replayRounds(d);
    expect([starredBy(st, 1, 1), starredBy(st, 2, 1), starredBy(st, 4, 1)]).toEqual([false, true, true]);
    const u = undoVote(d);
    expect(u && replayRounds(u.doc).stars[1][1]).toBe(false);
  });

  it("a dislike drops the star; a star never rides on a dislike", () => {
    let d = startFunnel(flatDoc(4), 0);
    d = vote(d, 1, 0, 1, 1, true) as Doc;
    d = vote(d, 1, 0, -1, 2, true) as Doc;
    expect(replayRounds(d).stars[0][0]).toBe(false);
    expect(d.funnel?.events.at(-1)?.s).toBeUndefined();
  });

  it("a mass super like is one batch and skips the ones already starred", () => {
    let d = liked();
    d = vote(d, 1, 0, 1, 2, true) as Doc;
    const r = voteMany(d, 1, [0, 1, 2, 3], 1, 3, 9, true);
    expect(r.applied).toEqual([1, 2, 3]);
    expect(idx(replayRounds(r.doc).stars[0])).toEqual([0, 1, 2, 3]);
    expect(r.doc.funnel?.events.slice(-3).every((e) => e.b === 9 && e.s === 1)).toBe(true);
  });

  it("Flaws: a super keep stars a kept photo", () => {
    let d = liked();
    d = voteMany(d, 2, [0, 1], 1, 4, 2).doc;
    const k = vote(d, 3, 0, 1, 5, true);
    expect(k && replayRounds(k).stars[2][0]).toBe(true);
    expect(vote(d, 3, 0, 1, 5)).toBeNull(); // a plain keep on a kept photo is still nothing
  });
});

describe("turning photos", () => {
  it("snaps like Go's NormRot", () => {
    expect([0, 90, 180, 270, 360, -90, 450, 80, 44, 316, Number.NaN].map(normRot)).toEqual([0, 90, 180, 270, 0, 270, 90, 90, 0, 0, 0]);
  });

  it("turns right and left, a quarter at a time, and drops rot at 0", () => {
    const d0 = flatDoc(3);
    const w = d0.items[1]?.w ?? 0;
    const h = d0.items[1]?.h ?? 0;
    let d = rotateItems(d0, [1], 1);
    expect(rotOf(d, 1)).toBe(90);
    expect(aspectOf(d, 1)).toBeCloseTo(h / w);
    expect(d.items[0]).toBe(d0.items[0]); // the others are untouched
    d = rotateItems(d, [1], -1);
    expect("rot" in (d.items[1] ?? {})).toBe(false);
    expect(rotOf(rotateItems(d, [1], -1), 1)).toBe(270);
    expect(rotateItems(d, [99], 1)).toBe(d);
  });
});

function started(n = 10, target = 3): Doc {
  return startFunnel(flatDoc(n, target), 1000);
}

describe("startFunnel", () => {
  it("starts once", () => {
    const d = flatDoc(5, 7);
    const s = startFunnel(d, 123);
    expect(s.funnel).toEqual({ version: 3, started: 123, cap1: 4, cap4: 7, round: 1, reached: 1, seen1: -1, visited2: [], visited3: [], events: [], finished: 0 });
    expect(d.funnel).toBeFalsy();
    expect(startFunnel(s, 999)).toBe(s);
  });
  it("replays an empty state without a funnel", () => {
    const st = replayRounds(flatDoc(3));
    expect(st.count1).toBe(0);
    expect(st.v1).toEqual([0, 0, 0]);
  });
});

describe("vote", () => {
  it("refuses with no funnel", () => {
    expect(vote(flatDoc(3), 1, 0, 1, 5)).toBeNull();
  });
  it("appends an immutable event with T", () => {
    const d = started();
    const d2 = vote(d, 1, 2, 1, 1500) as Doc;
    expect(d2.funnel?.events).toEqual([{ r: 1, i: 2, v: 1, t: 500 }]);
    expect(d.funnel?.events).toEqual([]);
    expect(replayRounds(d2).liked1[2]).toBe(true);
  });
  it("clamps T at 0", () => {
    const d2 = vote(started(), 1, 0, 1, 10) as Doc;
    expect(d2.funnel?.events[0]?.t).toBe(0);
  });
  it("refuses out of range and no change", () => {
    const d = started();
    expect(vote(d, 1, 99, 1, 2000)).toBeNull();
    expect(vote(d, 1, 0, 0, 2000)).toBeNull();
    const d2 = vote(d, 1, 0, 1, 2000) as Doc;
    expect(vote(d2, 1, 0, 1, 2001)).toBeNull();
    expect(vote(d2, 1, 0, -1, 2001)).not.toBeNull();
  });
  it("refuses a Round 1 like over cap1", () => {
    let d = started();
    d = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), cap1: 2 } };
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2000) as Doc;
    expect(vote(d, 1, 2, 1, 2000)).toBeNull();
    expect(vote(d, 1, 2, -1, 2000)).not.toBeNull();
  });
  it("refuses ineligible Rounds 2, 3 and 4", () => {
    let d = started();
    expect(vote(d, 2, 0, 1, 2000)).toBeNull(); // not liked in round 1
    expect(vote(d, 3, 0, -1, 2000)).toBeNull();
    expect(vote(d, 4, 0, 1, 2000)).toBeNull();
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2000) as Doc;
    expect(vote(d, 2, 0, 1, 2000)).not.toBeNull();
    // Round 3 only takes what is good enough.
    expect(vote(d, 3, 0, -1, 2000)).toBeNull();
    const good = vote(d, 2, 0, 1, 2000) as Doc;
    expect(vote(good, 3, 0, -1, 2000)).not.toBeNull();
    expect(vote(good, 3, 1, -1, 2000)).toBeNull(); // liked but unmarked: doesn't go on
    expect(vote(good, 4, 0, 1, 2000)).not.toBeNull();
    // A photo marked "not" is out of Rounds 3 and 4.
    const not = vote(d, 2, 0, -1, 2000) as Doc;
    expect(vote(not, 3, 0, -1, 2000)).toBeNull();
    expect(vote(not, 4, 0, 1, 2000)).toBeNull();
    const cut = vote(good, 3, 0, -1, 2000) as Doc;
    expect(vote(cut, 4, 0, 1, 2000)).toBeNull();
  });
  it("Round 2 is positive: good, not and clear are three different votes", () => {
    let d = started();
    d = vote(d, 1, 0, 1, 2000) as Doc;
    expect(replayRounds(d).good2[0]).toBe(false); // unmarked doesn't go on
    expect(vote(d, 2, 0, 0, 2001)).toBeNull(); // clearing nothing is nothing
    const good = vote(d, 2, 0, 1, 2001) as Doc;
    expect(replayRounds(good).good2[0]).toBe(true);
    expect(vote(good, 2, 0, 1, 2002)).toBeNull();
    const not = vote(good, 2, 0, -1, 2002) as Doc;
    expect(not).not.toBeNull();
    expect(replayRounds(not).good2[0]).toBe(false);
    expect(replayRounds(not).v2[0]).toBe(-1);
    const clear = vote(not, 2, 0, 0, 2003) as Doc;
    expect(clear).not.toBeNull();
    expect(replayRounds(clear).v2[0]).toBe(0);
    expect(replayRounds(clear).good2[0]).toBe(false);
  });
  it("Round 3 counts keep and untouched as the same", () => {
    let d = started();
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 2, 0, 1, 2000) as Doc;
    expect(vote(d, 3, 0, 1, 2001)).toBeNull();
    expect(vote(d, 3, 0, 0, 2001)).toBeNull();
    const cut = vote(d, 3, 0, -1, 2001) as Doc;
    expect(replayRounds(cut).survives[0]).toBe(false);
    expect(replayRounds(vote(cut, 3, 0, 1, 2002) as Doc).survives[0]).toBe(true);
  });
  it("refuses a final like over cap4", () => {
    let d = started(6, 2);
    for (let i = 0; i < 4; i++) d = vote(d, 1, i, 1, 2000) as Doc;
    for (let i = 0; i < 4; i++) d = vote(d, 2, i, 1, 2000) as Doc;
    d = vote(d, 4, 0, 1, 2000) as Doc;
    d = vote(d, 4, 1, 1, 2000) as Doc;
    expect(vote(d, 4, 2, 1, 2000)).toBeNull();
    expect(vote(d, 4, 2, -1, 2000)).not.toBeNull();
    expect(replayRounds(d).count4).toBe(2);
    // Rounds 2 and 3 have no cap.
    expect(vote(d, 3, 2, -1, 2000)).not.toBeNull();
  });
  it("clears finished", () => {
    let d = started();
    d = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), finished: 5000 } };
    const d2 = vote(d, 1, 0, 1, 6000) as Doc;
    expect(d2.funnel?.finished).toBe(0);
    expect(d.funnel?.finished).toBe(5000);
  });
  it("matches a full replay after many votes (incremental cache)", () => {
    let d = started(40, 5);
    const rnd = (k: number) => (k * 7919 + 13) % 40;
    for (let k = 0; k < 300; k++) {
      const round = ((k % 4) + 1) as RoundNo;
      const v = ([1, -1, 0, 1] as Vote[])[k % 4] as Vote;
      const nd = vote(d, round, rnd(k), v, 2000 + k);
      if (nd) d = nd;
    }
    const fresh: Doc = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), events: [...(d.funnel?.events ?? [])] } };
    expect(replayRounds(d)).toEqual(replayRounds(fresh));
  });
});

describe("undo and redo", () => {
  it("round trips", () => {
    let d = started();
    expect(undoVote(d)).toBeNull();
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2001) as Doc;
    const u = undoVote(d);
    expect(u?.events).toEqual([{ r: 1, i: 1, v: 1, t: 1001 }]);
    expect(u?.doc.funnel?.events).toHaveLength(1);
    expect(d.funnel?.events).toHaveLength(2);
    expect(replayRounds(u?.doc as Doc).count1).toBe(1);
    const r = redoVote(u?.doc as Doc, u?.events as PicksFunnelEvent[]);
    expect(r.funnel?.events).toEqual(d.funnel?.events);
    expect(replayRounds(r)).toEqual(replayRounds(d));
  });
});

describe("voteMany", () => {
  const range = (n: number, to?: number) => (to === undefined ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: to - n }, (_, i) => n + i));
  const evs = (d: Doc) => d.funnel?.events ?? [];

  it("applies a batch in the given order, every event carrying b", () => {
    const d = started(10);
    const r = voteMany(d, 1, [3, 1, 2], 1, 1500, 7);
    expect(r.applied).toEqual([3, 1, 2]);
    expect(r.refused).toEqual([]);
    expect(evs(r.doc)).toEqual([
      { r: 1, i: 3, v: 1, t: 500, b: 7 },
      { r: 1, i: 1, v: 1, t: 500, b: 7 },
      { r: 1, i: 2, v: 1, t: 500, b: 7 },
    ]);
    expect(replayRounds(r.doc).count1).toBe(3);
    expect(evs(d)).toEqual([]);
  });

  it("skips no-ops, duplicates and out of range silently", () => {
    let d = started(10);
    d = vote(d, 1, 0, 1, 2000) as Doc;
    const r = voteMany(d, 1, [0, 1, 1, 99, -1], 1, 2100, 1);
    expect(r.applied).toEqual([1]);
    expect(r.refused).toEqual([]);
    expect(voteMany(d, 1, [0], 1, 2100, 1).doc).toBe(d);
    // Clearing what isn't marked is nothing either.
    expect(voteMany(d, 1, [5, 6], 0, 2100, 1).applied).toEqual([]);
  });

  it("clears finished and does nothing with no funnel", () => {
    let d = started(4);
    d = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), finished: 5000 } };
    expect(voteMany(d, 1, [0], 1, 6000, 1).doc.funnel?.finished).toBe(0);
    expect(voteMany(flatDoc(3), 1, [0], 1, 6000, 1).applied).toEqual([]);
  });

  it("likes up to the cap in the order given and refuses the rest", () => {
    let d = started(20);
    d = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), cap1: 5 } };
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2000) as Doc;
    const r = voteMany(d, 1, [1, 2, 3, 4, 5, 6], 1, 2100, 2);
    expect(r.applied).toEqual([2, 3, 4]); // 1 is already liked
    expect(r.refused).toEqual([5, 6]);
    expect(replayRounds(r.doc).count1).toBe(5);
    // Dislikes pass the cap.
    expect(voteMany(r.doc, 1, [5, 6], -1, 2200, 3).applied).toEqual([5, 6]);
  });

  it("final likes stop at cap4", () => {
    let d = started(8, 2);
    d = voteMany(d, 1, range(6), 1, 2000, 1).doc;
    d = voteMany(d, 2, range(6), 1, 2000, 2).doc;
    const r = voteMany(d, 4, range(8), 1, 2100, 3);
    expect(r.applied).toEqual([0, 1]);
    expect(r.refused).toEqual([2, 3, 4, 5]); // 6 and 7 aren't in the final: ineligible, silent
    expect(replayRounds(r.doc).count4).toBe(2);
  });

  it("Round 2 marks only the Round 1 likes: good, not and clear are distinct", () => {
    let d = started(6);
    d = voteMany(d, 1, [0, 1, 2], 1, 2000, 1).doc;
    const good = voteMany(d, 2, range(6), 1, 2100, 2);
    expect(good.applied).toEqual([0, 1, 2]);
    expect(replayRounds(good.doc).count2).toBe(3);
    // Good on a good photo is nothing; "not" and then clear are both something.
    expect(voteMany(good.doc, 2, [0], 1, 2200, 3).applied).toEqual([]);
    const not = voteMany(good.doc, 2, [0, 1], -1, 2200, 3);
    expect(not.applied).toEqual([0, 1]);
    expect(replayRounds(not.doc).good2.filter(Boolean)).toHaveLength(1);
    expect(voteMany(not.doc, 2, [0, 5], 0, 2300, 4).applied).toEqual([0]);
    expect(voteMany(d, 2, [0], 0, 2200, 3).applied).toEqual([]);
    expect(voteMany(d, 2, [4], 1, 2200, 3).applied).toEqual([]);
  });

  it("Round 3 takes the good-enough photos and treats kept as 0 and 1 alike", () => {
    let d = started(6);
    d = voteMany(d, 1, range(6), 1, 2000, 1).doc;
    d = voteMany(d, 2, [0, 1, 2], 1, 2000, 2).doc;
    const r = voteMany(d, 3, range(6), -1, 2100, 3);
    expect(r.applied).toEqual([0, 1, 2]); // 3..5 aren't good enough: silent
    expect(replayRounds(r.doc).count3).toBe(0);
    expect(voteMany(r.doc, 3, [0], 1, 2200, 4).applied).toEqual([0]);
    expect(voteMany(r.doc, 3, [4], 1, 2200, 4).applied).toEqual([]);
    expect(voteMany(d, 3, [0], 1, 2200, 4).applied).toEqual([]); // keeping a kept photo is nothing
    expect(voteMany(d, 4, [4], 1, 2200, 4).applied).toEqual([]);
  });

  it("matches a full replay and keeps the cache incremental", () => {
    let d = started(60, 5);
    d = voteMany(d, 1, range(40), 1, 2000, 1).doc;
    d = voteMany(d, 1, range(0, 40).filter((i) => i % 3 === 0), -1, 2100, 2).doc;
    d = vote(d, 1, 50, 1, 2200) as Doc;
    const fresh: Doc = { ...d, funnel: { ...(d.funnel as NonNullable<Doc["funnel"]>), events: [...evs(d)] } };
    expect(replayRounds(d)).toEqual(replayRounds(fresh));
  });

  it("does 400 photos in under 5 ms", () => {
    let d = started(1300, 20);
    d = voteMany(d, 1, range(300), 1, 2000, 1).doc; // a realistic log to carry
    replayRounds(d);
    const times = [0, 1, 2, 3, 4].map(() => {
      const t0 = performance.now();
      const r = voteMany(d, 1, range(300, 700), -1, 3000, 2);
      const ms = performance.now() - t0;
      expect(r.applied).toHaveLength(400);
      return ms;
    });
    const best = Math.min(...times); // about 0.1 ms on the dev box
    expect(best).toBeLessThan(5);
  });
});

describe("batches", () => {
  it("undo pops a whole batch and redo puts it back", () => {
    let d = started(10);
    d = vote(d, 1, 9, 1, 2000) as Doc;
    d = voteMany(d, 1, [0, 1, 2], 1, 2100, 4).doc;
    d = voteMany(d, 1, [3, 4], 1, 2200, 5).doc;
    const u1 = undoVote(d) as NonNullable<ReturnType<typeof undoVote>>;
    expect(u1.events.map((e) => e.i)).toEqual([3, 4]);
    const u2 = undoVote(u1.doc) as NonNullable<ReturnType<typeof undoVote>>;
    expect(u2.events.map((e) => e.i)).toEqual([0, 1, 2]);
    expect(replayRounds(u2.doc).count1).toBe(1);
    const u3 = undoVote(u2.doc) as NonNullable<ReturnType<typeof undoVote>>;
    expect(u3.events).toHaveLength(1); // the single vote
    const back = redoVote(redoVote(u2.doc, u2.events), u1.events);
    expect(back.funnel?.events).toEqual(d.funnel?.events);
    expect(replayRounds(back)).toEqual(replayRounds(d));
  });

  it("only directly preceding events of the same batch go; b absent or 0 is one vote", () => {
    let d = started(10);
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2000) as Doc;
    expect((undoVote(d) as NonNullable<ReturnType<typeof undoVote>>).events).toHaveLength(1);
    d = voteMany(d, 1, [2], 1, 2100, 3).doc;
    d = vote(d, 1, 5, 1, 2200) as Doc;
    d = voteMany(d, 1, [3, 4], 1, 2300, 3).doc; // the same number again, not adjacent to the first
    expect((undoVote(d) as NonNullable<ReturnType<typeof undoVote>>).events.map((e) => e.i)).toEqual([3, 4]);
  });

  it("nextBatch is one more than the largest", () => {
    let d = started(10);
    expect(nextBatch(d)).toBe(1);
    d = voteMany(d, 1, [0, 1], 1, 2000, 6).doc;
    expect(nextBatch(d)).toBe(7);
  });
});

describe("roundItems", () => {
  it("lists each round", () => {
    const d = flatDoc(6, 3);
    d.setups = [
      { id: 0, name: "A", items: [0, 1, 2] },
      { id: 1, name: "B", items: [3, 4] },
    ];
    let s = startFunnel(d, 0);
    for (const i of [0, 2, 4, 5]) s = vote(s, 1, i, 1, 1) as Doc;
    for (const i of [0, 2, 5]) s = vote(s, 2, i, 1, 2) as Doc; // 4 is liked but never marked
    s = vote(s, 3, 2, -1, 3) as Doc;
    const st = replayRounds(s);
    expect(roundItems(s, st, 1)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(roundItems(s, st, 2, 0)).toEqual([0, 2]);
    expect(roundItems(s, st, 2, 1)).toEqual([4]);
    expect(roundItems(s, st, 2, -1)).toEqual([5]);
    expect(roundItems(s, st, 2, 77)).toEqual([]);
    // Round 3 shows the good-enough photos of the set (a cut one stays on screen), never the bare likes.
    expect(roundItems(s, st, 3, 0)).toEqual([0, 2]);
    expect(roundItems(s, st, 3, 1)).toEqual([]);
    expect(roundItems(s, st, 3, -1)).toEqual([5]);
    expect(roundItems(s, st, 4)).toEqual([0, 5]);
    expect(roundItems(s, st, 2, -1000, true)).toEqual([0, 2, 4, 5]);
    expect(roundItems(s, st, 3, -1000, true)).toEqual([0, 2, 5]);
  });
});

describe("rows", () => {
  it("defaultRows is about one row per 180 px, 3 to 10", () => {
    expect([600, 720, 1080, 1440, 2160].map(defaultRows)).toEqual([3, 4, 6, 8, 10]);
    expect([100, 3000].map(defaultRows)).toEqual([3, 10]);
  });
  it("allows up to 12 rows", () => {
    expect(MAX_ROWS).toBe(12);
  });
  it("fitRows", () => {
    expect(fitRows([], 1000, 600)).toBe(1);
    expect(fitRows([1.5, 1.5], 2000, 600)).toBe(1);
    // 20 landscape photos: one row would be 20 wide; needs several rows.
    const many = new Array<number>(20).fill(1.5);
    const r = fitRows(many, 1000, 600);
    expect(r).not.toBeNull();
    expect(r as number).toBeGreaterThan(1);
    expect(fitRows(new Array<number>(500).fill(1.5), 1000, 600)).toBeNull();
  });
  it("fitLayout keeps the layout with the most photo area that fits", () => {
    const seven = [0.667, 0.667, 1.5, 1.5, 1.5, 1.5, 1.5];
    const f = fitLayout(seven, 960, 568);
    expect(f).not.toBeNull();
    const { rows, widthScale } = f as { rows: number; widthScale: number };
    const h = totalHeight(justify(seven, 960 * widthScale, rowHeightFor(rows, 568) * widthScale));
    expect(h).toBeLessThanOrEqual(568 + 1);
    expect(h).toBeGreaterThan(568 * 0.7); // most of the height (more area can mean a full-width layout that ends a little short)
    // and beats whole rows per screen on photo area
    const whole = justify(seven, 960, rowHeightFor(fitRows(seven, 960, 568) as number, 568));
    const area = (rs: ReturnType<typeof justify>, k: number) => rs.reduce((a, r) => a + r.tiles.reduce((b, t) => b + t.width * r.height, 0), 0) * k * k;
    expect(area(justify(seven, 960, rowHeightFor(rows, 568)), widthScale)).toBeGreaterThanOrEqual(area(whole, 1));
    expect(fitLayout([], 960, 568)).toEqual({ rows: 1, widthScale: 1 });
  });
  it("aspectOf", () => {
    const d = flatDoc(2);
    expect(aspectOf(d, 0)).toBeCloseTo(1.5);
    const it = d.items[1];
    if (it) {
      it.w = 0;
    }
    expect(aspectOf(d, 1)).toBe(1.5);
    expect(aspectOf(d, 50)).toBe(1.5);
  });
});

describe("performance", () => {
  it("votes on 1,300 items with 3,000 events in under 2 ms", () => {
    let d = startFunnel(flatDoc(1300, 100), 0);
    for (let k = 0; k < 3000; k++) {
      const round = (k % 3 === 0 ? 1 : k % 3 === 1 ? 2 : 3) as RoundNo;
      const nd = vote(d, round, (k * 37) % 1300, k % 5 === 0 ? -1 : 1, k);
      if (nd) d = nd;
    }
    expect(d.funnel?.events.length).toBeGreaterThan(300);
    // A fresh doc object with the same funnel (as after a store round trip) replays once, then votes are incremental.
    vote(d, 1, 1299, 1, 5000);
    const t0 = performance.now();
    const nd = vote(d, 1, 1298, -1, 6000) ?? vote(d, 1, 1298, 1, 6000);
    const ms = performance.now() - t0;
    console.log(`vote ms: ${ms.toFixed(3)}`);
    expect(nd).not.toBeNull();
    expect(ms).toBeLessThan(2);
  });
});

describe("defaultCap1", () => {
  it("is two thirds of the photos, rounded up (matches Go)", () => {
    for (const [n, want] of [[1, 1], [3, 2], [4, 3], [1300, 867], [1284, 856]] as const) expect(defaultCap1(n)).toBe(want);
  });
});
