import { describe, expect, it } from "vitest";
import { fitted, sameTwists } from "./kept";

const wall = (set: Record<string, number>, seed = 1) => ({ id: "through-the-wall", amount: 0.6, seed, off: false, set });

describe("saved twists", () => {
  it("bring their bars along as far as the print goes", () => {
    expect(fitted([wall({ from: 0, to: 40, muffle: 80 })], 32)[0]!.set).toEqual({ from: 0, to: 32, muffle: 80 });
    expect(fitted([wall({ from: 40, to: 48, muffle: 80 })], 32)[0]!.set).toEqual({ muffle: 80 });
  });
  it("know themselves again", () => {
    expect(sameTwists([wall({ from: 0, to: 9 }, 1)], [wall({ to: 9, from: 0 }, 7)])).toBe(true);
    expect(sameTwists([wall({ to: 9 })], [wall({ to: 10 })])).toBe(false);
  });
});
