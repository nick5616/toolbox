import { describe, expect, it } from "vitest";
import { planOf, type Board } from "./storePlan";

describe("a file that couldn't be read", () => {
  it("is left out of what the mixer loads, so the rest still plays", () => {
    const channel = (id: string, durationMs: number) => ({ id, name: id, path: `/${id}.wav`, side: "a", gainDb: 0, bpm: 0, firstMs: 0, durationMs });
    const board: Board = { channels: [channel("c1", 4000), channel("c2", 0)], tempoBpm: 120, values: {}, chords: [], seed: 1 };
    const plan = planOf(board);
    expect(plan.buffers.map((b) => b.id)).toEqual(["c1"]);
    expect(plan.lanes[1]!.clips).toEqual([]);
  });
});
