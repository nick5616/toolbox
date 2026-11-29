import { describe, expect, it } from "vitest";
import { PickState } from "@/lib/api";
import { makeDoc } from "./fixtures";
import {
  NONE,
  NOT_THIS,
  PICKED,
  REJECTED,
  SUGGESTED,
  acceptAllSuggestions,
  applySuggestions,
  burstMembers,
  choose,
  clampView,
  compareChoose,
  counter,
  faceView,
  mark,
  mergeAnalysis,
  nextBurst,
  nextPair,
  pictureAtX,
  storyOf,
  storyText,
  timelineSegments,
  xOfPicture,
  pickedCount,
  prevBurst,
  setItemNote,
  setSessionNote,
  setStars,
  setupLabel,
  setupRows,
  undo,
  type Doc,
} from "./logic";

function pickAll(doc: Doc, idx: number[]): Doc {
  return idx.reduce((d, i) => mark(d, i, PICKED), doc);
}

describe("marks", () => {
  it("transitions and returns the same object when nothing changes", () => {
    const d = makeDoc();
    const p = mark(d, 0, PICKED);
    expect(p.items[0]?.state).toBe(PICKED);
    expect(d.items[0]?.state).toBe(NONE); // immutable
    expect(mark(p, 0, PICKED)).toBe(p);
    expect(mark(p, 0, REJECTED).items[0]?.state).toBe(REJECTED);
    expect(mark(p, 0, NONE).items[0]?.state).toBe(NONE);
    expect(mark(d, 999, PICKED)).toBe(d);
  });

  it("clamps stars and notes", () => {
    const d = makeDoc();
    expect(setStars(d, 0, 9).items[0]?.stars).toBe(5);
    expect(setStars(d, 0, -1).items[0]?.stars).toBe(0);
    expect(setItemNote(d, 0, "x".repeat(900)).items[0]?.note).toHaveLength(500);
    expect(setSessionNote(d, "y".repeat(900)).note).toHaveLength(500);
  });
});

describe("counter", () => {
  it("says where you are against the target", () => {
    const d = makeDoc({ target: 3 });
    expect(counter(d)).toMatchObject({ label: "0 / 3 picked", action: "suggest" });
    expect(counter(pickAll(d, [0, 1, 2]))).toMatchObject({ label: "3 / 3 picked", action: "" });
    expect(counter(pickAll(d, [0, 1, 2, 3]))).toMatchObject({ label: "4 / 3 picked", action: "narrow" });
  });

  it("rejected, not-this and suggested don't count", () => {
    let d = makeDoc({ target: 3 });
    d = mark(mark(mark(d, 0, REJECTED), 1, NOT_THIS), 2, SUGGESTED);
    expect(pickedCount(d)).toBe(0);
  });
});

describe("bursts and setups", () => {
  const d = makeDoc({ setups: 2, bursts: 3, per: 3 });
  it("walks bursts both ways", () => {
    expect(burstMembers(d, 4)).toEqual([3, 4, 5]);
    expect(nextBurst(d, 4)).toBe(6);
    expect(nextBurst(d, 17)).toBe(17); // the end stays put
    expect(prevBurst(d, 4)).toBe(0);
    expect(prevBurst(d, 3)).toBe(0);
    expect(prevBurst(d, 0)).toBe(0);
    expect(prevBurst(d, 8)).toBe(3);
  });

  it("before grouping each picture is alone and one row holds everything", () => {
    const raw = makeDoc({ analyzed: 0 });
    expect(burstMembers(raw, 2)).toEqual([2]);
    expect(nextBurst(raw, 2)).toBe(3);
    const rows = setupRows(raw);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.items).toHaveLength(raw.items.length);
  });

  it("labels setups with counts", () => {
    const picked = pickAll(d, [0, 1]);
    expect(setupLabel(setupRows(picked)[0]!)).toBe("Setup 1 · 9 pictures · 2 picked");
  });
});

describe("compare", () => {
  it("picking one marks the others not-this, reversible with unmark", () => {
    let d = makeDoc();
    d = mark(d, 2, REJECTED);
    const c = compareChoose(d, [0, 1, 2], 1);
    expect(c.items.map((i) => i.state).slice(0, 3)).toEqual([NOT_THIS, PICKED, REJECTED]);
    expect(mark(c, 0, NONE).items[0]?.state).toBe(NONE);
  });
});

describe("suggestions", () => {
  it("only undecided pictures take a suggestion; accept all makes them picks", () => {
    let local = makeDoc();
    local = mark(mark(local, 0, REJECTED), 1, PICKED);
    const server = { ...local, items: local.items.map((it, i) => ({ ...it, state: i < 4 ? PickState.StateSuggested : it.state })) };
    const merged = applySuggestions(local, server);
    expect(merged.items.slice(0, 4).map((i) => i.state)).toEqual([REJECTED, PICKED, SUGGESTED, SUGGESTED]);
    expect(applySuggestions(merged, server)).toBe(merged);
    const accepted = acceptAllSuggestions(merged);
    expect(accepted.items.slice(0, 4).map((i) => i.state)).toEqual([REJECTED, PICKED, PICKED, PICKED]);
  });
});

describe("narrow", () => {
  it("pairs same burst first, then same setup, then the nearest", () => {
    // picks: 0 (setup 0, burst 0), 1 (burst 0), 20 (setup 1) -> the burst mates
    const d = makeDoc({ setups: 3, bursts: 5, per: 3, target: 1 });
    expect(nextPair(pickAll(d, [0, 1, 20]))).toEqual({ a: 0, b: 1, ok: true });
    // no burst mates: same setup (0 and 6 are setup 0, 20 is setup 1)
    expect(nextPair(pickAll(d, [0, 6, 20]))).toEqual({ a: 0, b: 6, ok: true });
    // all different setups: nearest in shooting order
    expect(nextPair(pickAll(d, [0, 16, 31]))).toEqual({ a: 16, b: 31, ok: true });
    expect(nextPair(pickAll(d, [0, 1, 20])).ok).toBe(true);
  });

  it("asks nothing at or below the target", () => {
    const d = makeDoc({ target: 3 });
    expect(nextPair(pickAll(d, [0, 5, 9])).ok).toBe(false);
    expect(nextPair(pickAll(d, [0])).ok).toBe(false);
  });

  it("reaches exactly the target in exactly picked - target rounds", () => {
    let d = pickAll(makeDoc({ setups: 3, bursts: 5, per: 3, target: 10 }), Array.from({ length: 31 }, (_, i) => i));
    let rounds = 0;
    for (;;) {
      const p = nextPair(d);
      if (!p.ok) break;
      d = choose(d, p.a, p.b, rounds % 2 === 0 ? p.a : p.b, 1000 + rounds);
      rounds++;
      expect(rounds).toBeLessThanOrEqual(21);
    }
    expect(rounds).toBe(21);
    expect(pickedCount(d)).toBe(10);
    expect(d.rounds).toHaveLength(21);
    expect(d.items.filter((i) => i.state === NOT_THIS)).toHaveLength(21);
  });

  it("the loser becomes not-this and undo restores it and pops the round", () => {
    const d = pickAll(makeDoc({ target: 1 }), [0, 1, 2]);
    const c = choose(d, 0, 1, 1, 42);
    expect(c.items[0]?.state).toBe(NOT_THIS);
    expect(c.items[1]?.state).toBe(PICKED);
    expect(c.rounds).toEqual([{ a: 0, b: 1, winner: 1, at: 42 }]);
    const u = undo(c);
    expect(u.items[0]?.state).toBe(PICKED);
    expect(u.rounds).toEqual([]);
    expect(undo(u)).toBe(u);
  });

  it("ignores answers that aren't between two picks", () => {
    const d = pickAll(makeDoc({ target: 1 }), [0, 1]);
    expect(choose(d, 0, 1, 5, 1)).toBe(d);
    expect(choose(d, 0, 4, 0, 1)).toBe(d);
  });
});

describe("merging the server's analysis", () => {
  it("takes groups and quality, keeps the user's decisions", () => {
    let local = makeDoc({ analyzed: 0, target: 7 });
    local = setItemNote(setStars(mark(local, 1, PICKED), 1, 4), 1, "crop tighter");
    local = setSessionNote(local, "for Nicole");
    const server = makeDoc({ analyzed: 1, target: 20 });
    server.items[1] = { ...server.items[1]!, state: NONE, faces: [{ x: 0.4, y: 0.2, w: 0.1, h: 0.1 }] };
    const m = mergeAnalysis(local, { ...server, analyzed: 123, signals: ["look"] });
    expect(m.analyzed).toBe(123);
    expect(m.setups).toHaveLength(3);
    expect(m.items[1]).toMatchObject({ state: PICKED, stars: 4, note: "crop tighter", burst: 0, faces: [{ x: 0.4 }] });
    expect(m.target).toBe(7);
    expect(m.note).toBe("for Nicole");
  });
});

describe("zoom", () => {
  it("zooms to the largest face, else the centre at 2x", () => {
    const d = makeDoc();
    expect(faceView(d.items[0])).toEqual({ zoom: 2, cx: 0.5, cy: 0.5 });
    const it = { ...d.items[0]!, faces: [{ x: 0.1, y: 0.1, w: 0.05, h: 0.05 }, { x: 0.6, y: 0.2, w: 0.2, h: 0.3 }] };
    const v = faceView(it);
    expect(v.cx).toBeCloseTo(0.7);
    expect(v.cy).toBeCloseTo(0.35);
    expect(v.zoom).toBeGreaterThan(1);
  });

  it("clamps", () => {
    expect(clampView({ zoom: 99, cx: -1, cy: 2 })).toEqual({ zoom: 8, cx: 0, cy: 1 });
    expect(clampView({ zoom: 0.2, cx: 0.5, cy: 0.5 }).zoom).toBe(1);
  });
});

describe("the story of the shoot", () => {
  it("says where the loupe is and how the edit is going", () => {
    let doc = makeDoc({ setups: 3, bursts: 2, per: 3, target: 3 });
    doc = mark(mark(doc, 1, PICKED), 7, PICKED);
    doc = mark(doc, 2, REJECTED);
    const s = storyOf(doc, 8);
    expect(s).toMatchObject({ setupAt: 1, setups: 3, inSetup: 3, setupSize: 6, pickedHere: 1, picked: 2, setupsPicked: 2, setupsBare: 1, decided: 3, total: 18 });
    expect(storyText(s)).toEqual({ here: "Setup 2 of 3 · picture 3 of 6 · 1 picked here", overall: "2 of 3 picked from 2 of 3 setups · 3 of 18 decided" });
    doc = mark(mark(doc, 12, PICKED), 13, PICKED);
    expect(storyText(storyOf(doc, 0)).overall).toBe("4 picked, 1 over 3 from 3 of 3 setups · 5 of 18 decided");
  });

  it("before grouping it counts pictures in the whole shoot", () => {
    const doc = makeDoc({ setups: 1, bursts: 4, per: 1, analyzed: 0 });
    expect(storyText(storyOf(doc, 2)).here).toBe("Picture 3 of 4");
  });

  it("lays the setups along the timeline by size and finds the picture under a point", () => {
    const doc = makeDoc({ setups: 2, bursts: 1, per: 10 }); // 10 + 10
    const segs = timelineSegments(doc, 203, 3);
    expect(segs.map((s) => [s.x, s.w])).toEqual([
      [0, 100],
      [103, 100],
    ]);
    expect(pictureAtX(segs, 0)).toBe(0);
    expect(pictureAtX(segs, 99)).toBe(9);
    expect(pictureAtX(segs, 101)).toBe(9); // in the gap: the setup before
    expect(pictureAtX(segs, 103)).toBe(10);
    expect(pictureAtX(segs, 500)).toBe(19);
    expect(xOfPicture(segs, 10)).toBe(108);
    expect(xOfPicture(segs, 99)).toBe(-1);
  });
});
