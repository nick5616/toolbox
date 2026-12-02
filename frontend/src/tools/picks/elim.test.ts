import { describe, expect, it } from "vitest";
import {
  applyResult,
  canGoToFinal,
  canSkipToMerge,
  elimGroups,
  elimState,
  goToFinal,
  judgeHeat,
  judgeProblem,
  nextHeat,
  normalizeElim,
  pendingBreak,
  planFor,
  setHeatSize,
  setTarget,
  sharesFor,
  skipToMerge,
  startElim,
  undoEntry,
  winners,
  type Elim,
  type Heat,
} from "./elim";
import { makeDoc } from "./fixtures";
import { NONE, NOT_THIS, PICKED, REJECTED, type Doc } from "./logic";

/** An elimination of groups with the given sizes (items numbered in order). */
function mk(sizes: number[], target: number, heatSize = 24): Elim {
  let n = 0;
  const groups = sizes.map((s) => Array.from({ length: s }, () => n++));
  return { version: 1, groups, setups: groups.map((_, g) => g), target, heatSize, entries: [], started: 1, done: 0 };
}

/** Judges `heat` keeping its first `keep` cards (the quota by default). */
function judge(e: Elim, heat: Heat, keep = heat.quota, at = 1): Elim {
  // Evenly spread keeps (so every group keeps somebody), at least one.
  const len = heat.items.length;
  const q = Math.min(len, Math.max(1, keep));
  const kept = heat.items.filter((_, i) => Math.floor(((i + 1) * q) / len) > Math.floor((i * q) / len));
  const next = judgeHeat(e, heat, kept, at);
  expect(next).not.toBe(e);
  return next;
}

/** Judges heats (keeping the quota) until `stop(heat)` says so or the elimination is done. */
function advance(e: Elim, stop: (h: Heat, e: Elim) => boolean = () => false, prefer?: (e: Elim) => number): Elim {
  for (let guard = 0; guard < 100000; guard++) {
    const h = nextHeat(e, prefer?.(e));
    if (!h || stop(h, e)) return e;
    e = judge(e, h);
  }
  throw new Error("did not finish");
}

/** What the Go side checks (modules/picks/document.go Elimination.check). */
function goCheck(e: Elim, n: number): string {
  const inGroup = new Set<number>();
  for (const g of e.groups) {
    if (g.length === 0) return "empty group";
    for (const i of g) {
      if (i < 0 || i >= n || inGroup.has(i)) return "bad item";
      inGroup.add(i);
    }
  }
  if (e.target < 1 || e.target > inGroup.size) return "target";
  if (e.heatSize < 6 || e.heatSize > 48) return "heat size";
  const out = new Set<number>();
  for (const en of e.entries) {
    if (en.kind === "heat") {
      if (en.cards.length === 0) return "no cards";
      const shown = new Set<number>();
      for (const i of en.cards) {
        if (!inGroup.has(i) || out.has(i) || shown.has(i)) return "card not in";
        shown.add(i);
      }
      for (const i of en.out) {
        if (!shown.has(i) || out.has(i)) return "cut a card it did not show";
        out.add(i);
      }
      if (out.size >= inGroup.size) return "nobody left";
    } else if (en.cards.length > 0 || en.out.length > 0) return "jump with cards";
  }
  const last = e.entries[e.entries.length - 1];
  if (e.done > 0 && (!last || last.kind !== "heat")) return "final missing";
  return "";
}

describe("planFor", () => {
  it("plans 1284 pictures down to 20", () => {
    expect(planFor([400, 400, 400, 84], 20)).toEqual([1284, 80, 40, 27, 20]);
    const sizes = Array.from({ length: 30 }, (_, i) => 40 + (i % 7) * 2 + (i === 0 ? 0 : 0));
    const total = sizes.reduce((a, b) => a + b, 0);
    const plan = planFor(sizes, 20);
    expect(plan[0]).toBe(total);
    expect(Math.abs((plan[1] as number) - 80)).toBeLessThanOrEqual(4);
    expect(plan[plan.length - 1]).toBe(20);
    for (let i = 1; i < plan.length; i++) expect(plan[i] as number).toBeLessThanOrEqual(plan[i - 1] as number);
  });

  it("has no sets stage when everything is within four times the target", () => {
    expect(planFor([30, 20], 20)).toEqual([50, 50, 25, 20]);
  });

  it("handles one group, and a target at or above the total", () => {
    expect(planFor([100], 10)).toEqual([100, 40, 20, 14, 10]);
    expect(planFor([5, 3], 10)).toEqual([8, 8, 8]);
    expect(planFor([], 5)).toEqual([0]);
  });

  it("matches what the engine does", () => {
    for (const [sizes, t] of [
      [[400, 400, 400, 84], 20],
      [[100], 10],
      [[30, 20], 20],
      [[200, 5, 90, 33, 61], 12],
    ] as [number[], number][]) {
      const plan = planFor(sizes, t);
      const e = advance(mk(sizes, t));
      expect(elimState(e).journey).toEqual(plan.filter((x, i) => i === 0 || x !== plan[i - 1]));
    }
  });
});

describe("shares", () => {
  it("add up to about four times the target, within 1..size", () => {
    const sizes = [400, 400, 400, 84, 1, 3];
    const shares = sharesFor(sizes, 20);
    sizes.forEach((s, i) => {
      expect(shares[i] as number).toBeGreaterThanOrEqual(1);
      expect(shares[i] as number).toBeLessThanOrEqual(s);
    });
    const sum = shares.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 80)).toBeLessThanOrEqual(sizes.length);
  });

  it("are the sizes when it all fits", () => {
    expect(sharesFor([10, 5], 5)).toEqual([10, 5]);
  });

  it("are topped up from the largest groups until they reach the target", () => {
    // 40 one-picture groups and one huge one with target 30: proportional shares are 1 each plus ~0.
    const sizes = [1000, ...Array.from({ length: 40 }, () => 1)];
    const shares = sharesFor(sizes, 30);
    expect(shares.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(30);
    expect(shares.slice(1).every((s) => s === 1)).toBe(true);
    // Tiny groups whose rounded shares fall below the target.
    const small = sharesFor([60, 60, 60, 60], 20); // 4*20*60/240 = 20 each
    expect(small).toEqual([20, 20, 20, 20]);
    const topped = sharesFor([100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100], 1);
    expect(topped.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
  });
});

describe("groups and starting", () => {
  it("makes one cohort per setup, leaves rejected out and keeps the ungrouped last", () => {
    const doc: Doc = makeDoc({ setups: 2, bursts: 2, per: 2 }); // 8 items, setups of 4
    doc.items[1] = { ...doc.items[1]!, state: REJECTED };
    doc.setups = [doc.setups[0]!, { ...doc.setups[1]!, items: [4, 5, 6] }]; // item 7 is ungrouped
    const withRejected = elimGroups(doc, false);
    expect(withRejected.groups).toEqual([[0, 1, 2, 3], [4, 5, 6], [7]]);
    expect(withRejected.setups).toEqual([0, 1, -1]);
    const without = elimGroups(doc, true);
    expect(without.groups).toEqual([[0, 2, 3], [4, 5, 6], [7]]);
  });

  it("drops empty cohorts and clamps the target and heat size", () => {
    const doc: Doc = makeDoc({ setups: 2, bursts: 1, per: 2 });
    for (const i of doc.setups[0]!.items) doc.items[i] = { ...doc.items[i]!, state: REJECTED };
    const e = startElim(doc, { target: 99, heatSize: 2, leaveOutRejected: true }, 5);
    expect(e.groups).toEqual([[2, 3]]);
    expect(e.setups).toEqual([1]);
    expect(e.target).toBe(2);
    expect(e.heatSize).toBe(6);
    expect(e.started).toBe(5);
    expect(startElim(doc, { target: 0, heatSize: 100, leaveOutRejected: false }, 1)).toMatchObject({ target: 1, heatSize: 48 });
  });

  it("normalises nulls from the wire", () => {
    expect(normalizeElim(null)).toBeNull();
    const e = normalizeElim({ version: 1, groups: [null as unknown as number[]], setups: null as unknown as number[], target: 1, heatSize: 24, entries: null as unknown as [], started: 0, done: 0 });
    expect(e?.groups).toEqual([[]]);
    expect(e?.entries).toEqual([]);
  });
});

describe("sets stage", () => {
  it("halves a set round by round down to its share", () => {
    // One group of 100, target 10: share 40; 100 -> 50 -> 40? k = max(40, 25) = 40 after 50
    const sizes = [100];
    let e = mk(sizes, 10);
    const counts: number[] = [];
    for (;;) {
      const st = elimState(e);
      if (st.stage !== "sets") break;
      counts.push(st.groups[0]!.alive);
      const h = nextHeat(e)!;
      // finish the whole round
      const round = h.round;
      while (nextHeat(e)?.stage === "sets" && nextHeat(e)!.round === round) e = judge(e, nextHeat(e)!);
    }
    expect(counts).toEqual([100, 50]);
    expect(elimState(e).groups[0]).toMatchObject({ alive: 40, settled: true });
  });

  it("goes round-robin, resumes a group mid-round and honours prefer", () => {
    let e = mk([30, 30, 30], 5, 6); // 90 > 20 so sets stage; shares ~ 7 each
    const order: number[] = [];
    const h1 = nextHeat(e)!;
    expect(h1.cohort).toBe(0);
    e = judge(e, h1);
    // group 0 is mid-round: resumed even with several groups waiting
    expect(nextHeat(e)!.cohort).toBe(0);
    expect(nextHeat(e)!.index).toBe(2);
    // prefer another group takes over, the first stays mid-round
    expect(nextHeat(e, 2)!.cohort).toBe(2);
    e = judge(e, nextHeat(e, 2)!);
    expect(elimState(e).groups[0]!.midRound).toBe(true);
    expect(elimState(e).groups[2]!.midRound).toBe(true);
    expect(elimState(e).lastGroup).toBe(2);
    // without prefer, the last group continues
    expect(nextHeat(e)!.cohort).toBe(2);
    // finish group 2's round: then the next after it cyclically (group 0, still mid-round)
    while (nextHeat(e)!.cohort === 2) e = judge(e, nextHeat(e)!);
    order.push(nextHeat(e)!.cohort);
    expect(order).toEqual([0]);
    // a settled group is never offered, even when preferred
    const small = mk([1, 100], 5);
    expect(nextHeat(small, 0)!.cohort).toBe(1);
  });

  it("visits every set in turn", () => {
    let e = mk([40, 40, 40], 5, 48);
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      const h = nextHeat(e)!;
      seen.push(h.cohort);
      e = judge(e, h);
    }
    expect(seen.slice(0, 3)).toEqual([0, 1, 2]);
    expect(seen.slice(3, 6)).toEqual([0, 1, 2]);
  });

  it("skips to merging only between rounds, and every set counts as down to its share", () => {
    let e = mk([30, 30, 30], 5, 6);
    expect(canSkipToMerge(e)).toBe(true);
    e = judge(e, nextHeat(e)!);
    expect(canSkipToMerge(e)).toBe(false);
    expect(skipToMerge(e, 9)).toBe(e);
    while (nextHeat(e)!.cohort === 0) e = judge(e, nextHeat(e)!);
    expect(canSkipToMerge(e)).toBe(true);
    const merged = skipToMerge(e, 9);
    const st = elimState(merged);
    expect(st.stage).toBe("merge");
    expect(st.groups.every((g) => g.settled)).toBe(true);
    expect(st.mergeRound).toBe(1);
    expect(st.journey[1]).toBe(st.alive.length);
    expect(canSkipToMerge(merged)).toBe(false);
    expect(merged.entries[merged.entries.length - 1]).toMatchObject({ kind: "toMerge", cards: [], out: [] });
  });
});

describe("heats", () => {
  it("are balanced and the quotas add up to the round's keep", () => {
    for (const heatSize of [12, 24, 36, 48]) {
      let e = mk([101], 8, heatSize);
      const h0 = nextHeat(e)!;
      const k = h0.roundKeep;
      expect(k).toBe(51);
      let sumQuota = 0;
      const lens: number[] = [];
      for (;;) {
        const h = nextHeat(e);
        if (!h || h.round !== 1) break;
        expect(h.count).toBe(Math.ceil(101 / heatSize));
        lens.push(h.items.length);
        sumQuota += h.quota;
        e = judge(e, h);
      }
      expect(Math.max(...lens) - Math.min(...lens)).toBeLessThanOrEqual(1);
      expect(Math.max(...lens)).toBeLessThanOrEqual(heatSize);
      expect(sumQuota).toBe(k);
      expect(lens.reduce((a, b) => a + b, 0)).toBe(101);
    }
  });

  it("follow a heat size changed mid-round", () => {
    let e = mk([100], 5, 12);
    e = judge(e, nextHeat(e)!); // 100 -> first heat of ceil(100/12)=9 heats, len 12
    expect(nextHeat(e)!.items.length).toBeLessThanOrEqual(12);
    e = setHeatSize(e, 48);
    const h = nextHeat(e)!;
    // 88 left: ceil(88/48) = 2 heats of 44
    expect(h.items.length).toBe(44);
    expect(h.index).toBe(2);
    expect(h.count).toBe(3);
    let sum = 0;
    let probe = mk([100], 5, 12);
    probe = judge(probe, nextHeat(probe)!);
    probe = setHeatSize(probe, 48);
    for (;;) {
      const x = nextHeat(probe);
      if (!x || x.round !== 1) break;
      sum += x.quota;
      probe = judge(probe, x);
    }
    const first = nextHeat(mk([100], 5, 12))!.quota;
    expect(sum + first).toBe(50);
    expect(setHeatSize(e, 2).heatSize).toBe(6);
    expect(setHeatSize(e, 99).heatSize).toBe(48);
    expect(setHeatSize(e, 48)).toBe(e);
  });

  it("keep the sets stage's heats inside one set", () => {
    let e = mk([30, 30], 3, 12);
    for (let i = 0; i < 4; i++) {
      const h = nextHeat(e)!;
      const g = e.groups[h.cohort]!;
      expect(h.items.every((x) => g.includes(x))).toBe(true);
      e = judge(e, h);
    }
  });
});

describe("merge stage", () => {
  const settledSets = (sizes: number[], t: number, heat = 24) => skipToMerge(mk(sizes, t, heat), 1);

  it("doubles the cohorts each round and keeps one half, then two thirds, then three quarters", () => {
    // 8 groups of 10, target 4: round 1 pairs (4 cohorts) keeps 1/2, round 2 groups of 4 keeps 2/3 …
    let e = settledSets([10, 10, 10, 10, 10, 10, 10, 10], 4, 48);
    let st = elimState(e);
    expect(st.stage).toBe("merge");
    expect(st.mergeRound).toBe(1);
    expect(st.cohorts).toEqual([[0, 1], [2, 3], [4, 5], [6, 7]]);
    expect(nextHeat(e)!.roundKeep).toBe(40);
    e = advance(e, (h) => h.round !== 1);
    st = elimState(e);
    expect(st.alive.length).toBe(40);
    expect(st.mergeRound).toBe(2);
    expect(st.cohorts).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
    expect(nextHeat(e)!.roundKeep).toBe(27);
    e = advance(e, (h) => h.round !== 2);
    st = elimState(e);
    expect(st.alive.length).toBe(27);
    expect(st.mergeRound).toBe(3);
    expect(st.cohorts).toEqual([[0, 1, 2, 3, 4, 5, 6, 7]]);
    // 27 -> ceil(27*3/4)=21 < 4+max(2,1)=6? no, 21 >= 6: another round
    expect(st.stage).toBe("merge");
    expect(nextHeat(e)!.roundKeep).toBe(21);
  });

  it("keeps one heat's quota inside the cohort, the round's total adding up", () => {
    let e = settledSets([30, 30, 30, 30], 6, 12);
    const keep = nextHeat(e)!.roundKeep;
    let total = 0;
    for (;;) {
      const h = nextHeat(e);
      if (!h || h.round !== 1) break;
      expect(h.stage).toBe("merge");
      const cohort = elimState(e).cohorts[h.cohort]!;
      expect(h.items.every((x) => cohort.some((g) => e.groups[g]!.includes(x)))).toBe(true);
      total += h.quota;
      e = judge(e, h);
    }
    expect(total).toBe(keep);
    expect(elimState(e).alive.length).toBe(keep);
  });

  it("takes cohorts in order, or the preferred one", () => {
    let e = settledSets([20, 20, 20, 20], 6, 48);
    expect(nextHeat(e)!.cohort).toBe(0);
    expect(nextHeat(e, 1)!.cohort).toBe(1);
    e = judge(e, nextHeat(e, 1)!);
    // cohort 1 has no heats left (one heat of 40): the first with heats left
    expect(nextHeat(e, 1)!.cohort).toBe(0);
    expect(nextHeat(e)!.cohort).toBe(0);
  });

  it("makes the final when the next round would get close to the target", () => {
    // T = 20: 80 -> 40 -> 27 -> final 20
    let e = settledSets([40, 40], 20, 48);
    const rounds: string[] = [];
    for (;;) {
      const h = nextHeat(e);
      if (!h) break;
      rounds.push(`${h.stage}${h.round}:${h.roundSize}`);
      if (h.stage === "final") {
        expect(h.quota).toBe(20);
        expect(h.items.length).toBe(27);
        expect(h.count).toBe(1);
      }
      e = judge(e, h);
    }
    expect([...new Set(rounds)]).toEqual(["merge1:80", "merge2:40", "final3:27"]);
    expect(elimState(e).stage).toBe("done");
    expect(winners(e).length).toBe(20);
    expect(e.done).toBeGreaterThan(0);
    expect(elimState(e).journey).toEqual([80, 40, 27, 20]);
  });

  it("is a final at once when everyone is already within the target", () => {
    const e = mk([5, 3], 8);
    expect(elimState(e).stage).toBe("final");
    const h = nextHeat(e)!;
    expect(h.stage).toBe("final");
    expect(h.items.length).toBe(8);
  });

  it("shows every survivor of a final even above the heat size", () => {
    let e = settledSets([60, 60], 50, 12);
    e = advance(e, (h) => h.stage === "final");
    const h = nextHeat(e)!;
    expect(h.items.length).toBeGreaterThan(48 > 0 ? 12 : 0);
    expect(h.items.length).toBe(elimState(e).alive.length);
  });

  it("jumps to the final at a round's start", () => {
    let e = settledSets([40, 40], 10, 48);
    expect(canGoToFinal(e)).toBe(true);
    expect(pendingBreak(e)).toBe("merge:1");
    const f = goToFinal(e, 3);
    expect(elimState(f).stage).toBe("final");
    expect(pendingBreak(f)).toBe("final");
    expect(canGoToFinal(f)).toBe(false);
    const h = nextHeat(f)!;
    expect(h.stage).toBe("final");
    expect(h.items.length).toBe(80);
    expect(h.quota).toBe(10);
    // not allowed mid-round
    e = judge(e, nextHeat(e)!);
    expect(canGoToFinal(e)).toBe(false);
    expect(goToFinal(e, 3)).toBe(e);
  });

  it("never gets stuck when a round couldn't cut anybody", () => {
    // Many merge rounds in: n small, j large.
    const e = advance(mk([2, 2, 2, 2, 2, 2, 2, 2, 2, 2], 1, 6));
    expect(winners(e).length).toBe(1);
  });
});

describe("undo", () => {
  it("round-trips across every boundary, including done", () => {
    let e = mk([40, 40, 40], 6, 12);
    const states: Elim[] = [e];
    let guard = 0;
    while (nextHeat(e) && guard++ < 1000) {
      if (canSkipToMerge(e) && e.entries.length > 8) e = skipToMerge(e, 2);
      else if (canGoToFinal(e) && elimState(e).mergeRound >= 2) e = goToFinal(e, 2);
      else e = judge(e, nextHeat(e)!);
      states.push(e);
    }
    expect(elimState(e).stage).toBe("done");
    expect(e.done).toBeGreaterThan(0);
    for (let i = states.length - 1; i > 0; i--) {
      e = undoEntry(e);
      expect(e.entries).toEqual((states[i - 1] as Elim).entries);
      expect(e.done).toBe(0);
      expect(elimState(e)).toEqual(elimState(states[i - 1] as Elim));
      expect(nextHeat(e)).toEqual(nextHeat(states[i - 1] as Elim));
    }
    expect(undoEntry(e)).toBe(e);
  });

  it("brings back the heat that was undone", () => {
    let e = mk([40, 40], 4, 12);
    const h = nextHeat(e)!;
    e = judge(e, h);
    expect(nextHeat(undoEntry(e))).toEqual(h);
  });
});

describe("judgeProblem and judgeHeat", () => {
  it("rejects cards from outside the heat and a final with nobody", () => {
    const e = mk([5, 3], 4); // total 8 > 4T? 8 <= 16, final at once
    const h = nextHeat(e)!;
    expect(judgeProblem(e, h, [h.items[0] as number])).toBe("");
    expect(judgeProblem(e, h, [999])).not.toBe("");
    expect(judgeProblem(e, h, [])).not.toBe("");
    expect(judgeHeat(e, h, [], 1)).toBe(e);
  });

  it("won't let a heat empty its cohort's round", () => {
    let e = mk([12, 100], 3, 12); // group 0 has 12, share is small
    const h = nextHeat(e)!;
    expect(h.cohort).toBe(0);
    expect(h.items.length).toBe(12);
    expect(judgeProblem(e, h, [])).not.toBe("");
    expect(judgeProblem(e, h, [h.items[0] as number])).toBe("");
    // with several heats, an early all-out heat is fine while others remain
    e = mk([30, 100], 3, 12);
    const first = nextHeat(e)!;
    expect(judgeProblem(e, first, [])).toBe("");
    e = judgeHeat(e, first, [], 1);
    const second = nextHeat(e)!;
    expect(second.cohort).toBe(0);
    e = judgeHeat(e, second, [], 1);
    const third = nextHeat(e)!;
    expect(third.items.length).toBeGreaterThan(0);
    expect(judgeProblem(e, third, [])).not.toBe("");
  });

  it("records cards, the ones that went out and the time, and sets done after the final", () => {
    let e = mk([5, 3], 4);
    const h = nextHeat(e)!;
    e = judgeHeat(e, h, h.items.slice(0, 4), 77);
    expect(e.entries[0]).toEqual({ kind: "heat", cards: h.items, out: h.items.slice(4), at: 77 });
    expect(e.done).toBe(77);
    expect(nextHeat(e)).toBeNull();
    expect(winners(e)).toEqual(h.items.slice(0, 4));
    expect(goCheck(e, 8)).toBe("");
  });

  it("winners is empty until done", () => {
    expect(winners(mk([40, 40], 4))).toEqual([]);
  });
});

describe("setTarget", () => {
  it("clamps to 1..alive", () => {
    const e = mk([5, 3], 4);
    expect(setTarget(e, 0).target).toBe(1);
    expect(setTarget(e, 50).target).toBe(8);
    expect(setTarget(e, 4)).toBe(e);
    expect(setTarget(e, 6).target).toBe(6);
    expect(nextHeat(setTarget(e, 6))!.quota).toBe(6);
  });
});

describe("applyResult", () => {
  it("picks the winners, makes the rest of the groups not-this-one and leaves everything else", () => {
    const doc: Doc = makeDoc({ setups: 1, bursts: 6, per: 1 }); // items 0..5
    const items = doc.items.slice();
    items[1] = { ...items[1]!, state: REJECTED };
    items[5] = { ...items[5]!, state: PICKED }; // outside the elimination
    const d: Doc = { ...doc, items };
    // groups cover 0..4 only
    let e: Elim = { version: 1, groups: [[0, 1, 2, 3, 4]], setups: [0], target: 2, heatSize: 24, entries: [], started: 1, done: 0 };
    const h = nextHeat(e)!;
    e = judgeHeat(e, h, [h.items[0] as number, h.items[2] as number], 3);
    const r = applyResult(d, e);
    expect(r.doc.items.map((i) => i.state)).toEqual([PICKED, REJECTED, PICKED, NOT_THIS, NOT_THIS, PICKED]);
    expect(r.changed).toEqual([0, 2, 3, 4]);
    expect(d.items[0]!.state).toBe(NONE);
    // not done: nothing
    const early = applyResult(d, mk([40, 40], 4));
    expect(early.doc).toBe(d);
    expect(early.changed).toEqual([]);
  });
});

// ---- the property test ----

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

describe("random play", () => {
  it("always ends with a winner, never cuts a picture twice and passes the Go checks", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rand = rng(seed);
      const nGroups = 1 + Math.floor(rand() * 12);
      const sizes = Array.from({ length: nGroups }, () => 1 + Math.floor(rand() * 60));
      const total = sizes.reduce((a, b) => a + b, 0);
      const target = 1 + Math.floor(rand() * Math.min(total, 30));
      const heatSize = [6, 12, 24, 36, 48][Math.floor(rand() * 5)] as number;
      let e = mk(sizes, target, heatSize);
      let steps = 0;
      while (nextHeat(e) && steps++ < 20000) {
        const roll = rand();
        if (roll < 0.04 && canSkipToMerge(e)) e = skipToMerge(e, steps);
        else if (roll < 0.08 && canGoToFinal(e)) e = goToFinal(e, steps);
        else if (roll < 0.12 && e.entries.length > 0) e = undoEntry(e);
        else if (roll < 0.15) e = setHeatSize(e, 6 + Math.floor(rand() * 43));
        else if (roll < 0.17 && elimState(e).stage === "final") e = setTarget(e, 1 + Math.floor(rand() * elimState(e).alive.length));
        else {
          const h = nextHeat(e, rand() < 0.3 ? Math.floor(rand() * 4) : undefined)!;
          expect(h.items.length).toBeGreaterThan(0);
          let kept = h.items.filter(() => rand() < 0.6);
          if (judgeProblem(e, h, kept) !== "") kept = h.items.slice();
          const next = judgeHeat(e, h, kept, steps);
          expect(next).not.toBe(e);
          e = next;
        }
        expect(goCheck(e, total)).toBe("");
      }
      expect(steps).toBeLessThan(20000);
      const w = winners(e);
      expect(w.length).toBeGreaterThanOrEqual(1);
      const out = new Set<number>();
      for (const en of e.entries) {
        for (const i of en.out) {
          expect(out.has(i)).toBe(false);
          out.add(i);
        }
      }
      expect(w.length + out.size).toBe(total);
      expect(w.every((i) => !out.has(i))).toBe(true);
    }
  });

  it("replays 5,000 pictures and thousands of entries quickly", () => {
    const sizes = Array.from({ length: 60 }, () => 84);
    let e = mk(sizes, 40, 12);
    let n = 0;
    while (nextHeat(e) && n++ < 3000) e = judge(e, nextHeat(e)!);
    expect(e.entries.length).toBeGreaterThan(300);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      const copy = { ...e };
      elimState(copy);
      nextHeat(copy, 3);
    }
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
