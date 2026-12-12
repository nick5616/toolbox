import { describe, expect, it } from "vitest";
import type { PicksFunnelEvent } from "@/lib/api";
import vectors from "../../../../core/testdata/picks-rounds.json";
import { flatDoc } from "./fixtures";
import type { Doc } from "./logic";
import { justify, rowHeightFor, totalHeight } from "./wall/layout";
import {
  aspectOf,
  defaultRows,
  fitLayout,
  fitRows,
  redoVote,
  replayRounds,
  roundItems,
  setsOf,
  startFunnel,
  undoVote,
  vote,
  type RoundNo,
  type Vote,
} from "./rounds";

interface Vec {
  name: string;
  items: number;
  cap1: number;
  cap3: number;
  setups: { id: number; name: string; items: number[] }[] | null;
  chunks: boolean;
  events: PicksFunnelEvent[] | null;
  want: { liked1: number[]; survives: number[]; picked3: number[]; count1: number; count2: number; count3: number; sets: { key: number; name: string; items: number[] }[] };
}

function docFor(v: Vec): Doc {
  const d = flatDoc(v.items, v.cap3);
  d.setups = v.setups ?? [];
  d.funnel = { version: 1, started: 0, cap1: v.cap1, cap3: v.cap3, round: 1, reached: 1, seen1: -1, visited2: [], events: v.events ?? [], finished: 0 };
  return d;
}

const idx = (b: boolean[]) => b.flatMap((x, i) => (x ? [i] : []));

describe("shared vectors", () => {
  for (const v of vectors as Vec[]) {
    it(v.name, () => {
      const d = docFor(v);
      const st = replayRounds(d);
      expect(idx(st.liked1)).toEqual(v.want.liked1);
      expect(idx(st.survives)).toEqual(v.want.survives);
      expect(idx(st.picked3)).toEqual(v.want.picked3);
      expect([st.count1, st.count2, st.count3]).toEqual([v.want.count1, v.want.count2, v.want.count3]);
      expect(setsOf(d, v.chunks)).toEqual(v.want.sets);
    });
  }
});

function started(n = 10, target = 3): Doc {
  return startFunnel(flatDoc(n, target), 1000);
}

describe("startFunnel", () => {
  it("starts once", () => {
    const d = flatDoc(5, 7);
    const s = startFunnel(d, 123);
    expect(s.funnel).toEqual({ version: 1, started: 123, cap1: 400, cap3: 7, round: 1, reached: 1, seen1: -1, visited2: [], events: [], finished: 0 });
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
  it("refuses ineligible Round 2 and Round 3", () => {
    let d = started();
    expect(vote(d, 2, 0, -1, 2000)).toBeNull();
    expect(vote(d, 3, 0, 1, 2000)).toBeNull();
    d = vote(d, 1, 0, 1, 2000) as Doc;
    d = vote(d, 1, 1, 1, 2000) as Doc;
    expect(vote(d, 2, 0, -1, 2000)).not.toBeNull();
    const cut = vote(d, 2, 0, -1, 2000) as Doc;
    expect(vote(cut, 3, 0, 1, 2000)).toBeNull();
  });
  it("refuses a Round 3 like over cap3", () => {
    let d = started(6, 2);
    for (let i = 0; i < 4; i++) d = vote(d, 1, i, 1, 2000) as Doc;
    d = vote(d, 3, 0, 1, 2000) as Doc;
    d = vote(d, 3, 1, 1, 2000) as Doc;
    expect(vote(d, 3, 2, 1, 2000)).toBeNull();
    expect(vote(d, 3, 2, -1, 2000)).not.toBeNull();
    expect(replayRounds(d).count3).toBe(2);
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
      const round = ((k % 3) + 1) as RoundNo;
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
    expect(u?.event).toEqual({ r: 1, i: 1, v: 1, t: 1001 });
    expect(u?.doc.funnel?.events).toHaveLength(1);
    expect(d.funnel?.events).toHaveLength(2);
    expect(replayRounds(u?.doc as Doc).count1).toBe(1);
    const r = redoVote(u?.doc as Doc, u?.event as PicksFunnelEvent);
    expect(r.funnel?.events).toEqual(d.funnel?.events);
    expect(replayRounds(r)).toEqual(replayRounds(d));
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
    s = vote(s, 2, 2, -1, 2) as Doc;
    const st = replayRounds(s);
    expect(roundItems(s, st, 1)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(roundItems(s, st, 2, 0)).toEqual([0, 2]);
    expect(roundItems(s, st, 2, 1)).toEqual([4]);
    expect(roundItems(s, st, 2, -1)).toEqual([5]);
    expect(roundItems(s, st, 2, 77)).toEqual([]);
    expect(roundItems(s, st, 3)).toEqual([0, 4, 5]);
    expect(roundItems(s, st, 2, -1000, true)).toEqual([0, 2, 4, 5]);
  });
});

describe("rows", () => {
  it("defaultRows", () => {
    expect([600, 720, 1200, 1440, 3000].map(defaultRows)).toEqual([3, 3, 5, 6, 6]);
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
