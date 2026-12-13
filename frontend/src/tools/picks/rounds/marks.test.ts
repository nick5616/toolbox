import { describe, expect, it } from "vitest";
import { flatDoc } from "../fixtures";
import { replayRounds, startFunnel, vote, type RoundNo, type Vote } from "../rounds";
import type { Doc } from "../logic";
import { markAfter, markOf, markWord, paintValue, voteFor, voteForAct } from "./marks";

function doc(): Doc {
  let d = startFunnel(flatDoc(6), 0);
  const v = (r: RoundNo, i: number, x: Vote) => {
    d = vote(d, r, i, x, 1) as Doc;
  };
  for (const i of [0, 1, 2, 3]) v(1, i, 1);
  v(2, 0, 1);
  v(2, 1, 1);
  v(2, 2, -1);
  v(3, 1, -1);
  v(4, 0, 1);
  return d;
}

describe("markOf", () => {
  it("reads each round's own vote; Round 3 starts everything kept", () => {
    const st = replayRounds(doc());
    expect([0, 1, 2, 3, 4].map((i) => markOf(st, 1, i))).toEqual([1, 1, 1, 1, 0]);
    // Round 2 is positive: unmarked is 0, not is -1.
    expect([0, 1, 2, 3].map((i) => markOf(st, 2, i))).toEqual([1, 1, -1, 0]);
    // Round 3: kept (1) unless cut.
    expect([0, 1].map((i) => markOf(st, 3, i))).toEqual([1, -1]);
    expect([0, 1].map((i) => markOf(st, 4, i))).toEqual([1, 0]);
  });
});

describe("voteFor and paintValue", () => {
  it("good and like walls toggle: the half that is on clears", () => {
    for (const mode of ["like", "good"] as const) {
      expect(voteFor(mode, "left", 0)).toBe(1);
      expect(voteFor(mode, "left", 1)).toBe(0);
      expect(voteFor(mode, "left", -1)).toBe(1);
      expect(voteFor(mode, "right", 0)).toBe(-1);
      expect(voteFor(mode, "right", -1)).toBe(0);
      expect(markAfter(mode, 0)).toBe(0);
      expect(markAfter(mode, -1)).toBe(-1);
    }
  });
  it("the keep wall: left un-cuts, right cuts or un-cuts", () => {
    expect(voteFor("keep", "left", 1)).toBeNull();
    expect(voteFor("keep", "left", -1)).toBe(1);
    expect(voteFor("keep", "right", 1)).toBe(-1);
    expect(voteFor("keep", "right", -1)).toBe(0);
    expect(paintValue("keep", "left", 1)).toBe(1);
    expect(markAfter("keep", 0)).toBe(1);
  });
});

describe("voteForAct", () => {
  it("rounds 1, 2 and 4 set like / dislike / clear and never toggle", () => {
    for (const round of [1, 2, 4] as const) {
      expect(voteForAct(round, "like", 0)).toBe(1);
      expect(voteForAct(round, "like", 1)).toBeNull();
      expect(voteForAct(round, "dislike", 1)).toBe(-1);
      expect(voteForAct(round, "dislike", -1)).toBeNull();
      expect(voteForAct(round, "clear", 0)).toBeNull();
      expect(voteForAct(round, "clear", -1)).toBe(0);
    }
  });
  it("round 3 keeps, cuts and un-cuts", () => {
    expect(voteForAct(3, "like", 1)).toBeNull();
    expect(voteForAct(3, "like", -1)).toBe(1);
    expect(voteForAct(3, "dislike", 1)).toBe(-1);
    expect(voteForAct(3, "dislike", -1)).toBeNull();
    expect(voteForAct(3, "clear", -1)).toBe(0);
    expect(voteForAct(3, "clear", 1)).toBeNull();
  });
});

describe("markWord", () => {
  it("uses each round's words", () => {
    expect([1, -1, 0].map((m) => markWord("good", m))).toEqual(["good", "not", "not decided"]);
    expect([1, -1, 0].map((m) => markWord("keep", m))).toEqual(["kept", "cut", "kept"]);
    expect([1, -1, 0].map((m) => markWord("like", m))).toEqual(["liked", "disliked", "not decided"]);
  });
});
