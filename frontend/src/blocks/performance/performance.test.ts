import { describe, expect, it } from "vitest";
import { faithful, moveTo, newId, playingPath, resize, restore, retarget, reverse, shorten, smooth } from "./path";
import { sentence } from "./sentences";
import { RECIPES, swap } from "./swap";
import type { Move, ControlInfo } from "./types";

const raw = Array.from({ length: 21 }, (_, i) => ({ t: i / 20, v: 0.5 + i / 40 }));
const move = (over: Partial<Move> = {}): Move => ({ id: newId("m"), control: "filter", target: "c4", startMs: 74080, durationMs: 2100, from: 0.5, to: 1, curve: [{ t: 0, v: 0.5 }, { t: 1, v: 1 }], raw, seed: 0, layer: 0, off: false, ...over });
const info = { target: "c4", control: "filter", label: "filter", name: "Music", kind: "knob", neutral: 0.5, hidden: false, format: (v: number) => `${Math.round(v * 100)}%` } as unknown as ControlInfo;

describe("performance paths", () => {
  it("plays the raw path while the curve still describes it", () => {
    const m = move();
    expect(faithful(m.curve, m.raw)).toBe(true);
    expect(playingPath(m)).toEqual(m.raw);
  });

  it("moves, stretches and retargets without losing the hand", () => {
    const m = resize(moveTo(move(), 80000), 4200);
    expect([m.startMs, m.durationMs, playingPath(m).length]).toEqual([80000, 4200, raw.length]);
    const r = retarget(m, 0.2, 0.8);
    expect([r.from, r.to]).toEqual([0.2, 0.8]);
    expect(playingPath(r).at(-1)!.v).toBeCloseTo(0.8, 6);
  });

  it("reverses, smooths, shortens and gives back the raw feel", () => {
    const m = move();
    expect([reverse(m).from, reverse(m).to]).toEqual([1, 0.5]);
    expect(shorten(m).durationMs).toBe(1050);
    const back = restore(smooth(retarget(m, 0.5, 0.7)));
    expect(playingPath(back)).toEqual(m.raw);
    expect(back.to).toBe(1);
  });

  it("says a move in a sentence", () => {
    const text = sentence(move(), info, [{ ms: 0, beat: 0, bpm: 135.9 }]);
    expect(text).toContain("50% to 100% over 2.1 s");
    expect(text).toContain("74.08 s");
    expect(text).toMatch(/bar 42/);
  });
});

describe("swap", () => {
  it("fills the same gap and leaves the knob where the old move did", () => {
    const m = move();
    for (const recipe of RECIPES) {
      const { moves, added } = swap([m], [m.id], recipe, 600, () => 0.5);
      expect(added.length).toBeGreaterThan(0);
      for (const a of moves) {
        expect(a.startMs).toBeGreaterThanOrEqual(m.startMs - 1);
        expect(a.startMs + a.durationMs).toBeLessThanOrEqual(m.startMs + m.durationMs + 1);
      }
      const last = moves.filter((a) => a.control === "filter").at(-1);
      if (last) expect(last.to).toBe(1);
    }
  });
});
