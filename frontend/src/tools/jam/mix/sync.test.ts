import { describe, expect, it } from "vitest";
import { drift, groove, landing, match, phraseAt, type Hits } from "./sync";

/** Kick, hat and snare for so many bars; `late` ms behind its own grid. */
function song(bpm: number, late = 0, firstMs = 300, turn = 0): Hits {
  const beat = 60_000 / bpm;
  const ms: number[] = [];
  const amt: number[] = [];
  for (let b = 0; b < 64; b++) {
    for (const [at, a] of [[0, 1], [0.5, 0.3], [1, 0.8], [1.5, 0.3], [2, 0.9], [2.5, 0.35], [2.75, 0.5], [3, 0.8], [3.5, 0.3]] as const) {
      ms.push(firstMs + late + (b * 4 + at + turn) * beat);
      amt.push(a);
    }
  }
  return { ms, amt, bpm, firstMs };
}
const bar = 2; // 120

describe("beat matching", () => {
  it("leaves songs that already meet where they are", () => {
    const m = match(groove(song(120), 1, bar), groove(song(100), 1.2, bar), bar);
    expect(m.sec).toBe(0);
    expect(m.fit).toBeGreaterThan(0.9);
  });
  it("finds a grid that sits a little late, at another tempo", () => {
    const m = match(groove(song(120), 1, bar), groove(song(90, 24), 120 / 90, bar), bar);
    // 24 ms of a slower song are 18 ms once it plays faster
    expect(m.sec).toBeGreaterThan(0.012);
    expect(m.sec).toBeLessThan(0.024);
  });
  it("moves half a beat when its grid was heard on the off-beat", () => {
    const m = match(groove(song(120), 1, bar), groove(song(120, 0, 300, 0.5), 1, bar), bar);
    expect(Math.abs(drift(m.sec, 0.25, 0.5))).toBeLessThan(0.01);
  });
  it("follows a tempo that wanders", () => {
    const barsMs = Array.from({ length: 65 }, (_, i) => 500 + i * 2000 + 40 * Math.sin(i / 5));
    const ms = barsMs.slice(0, 64).flatMap((b, i) => [0, 0.25, 0.5, 0.75].map((x) => b + x * (barsMs[i + 1]! - b)));
    const wandering: Hits = { ms, amt: ms.map(() => 1), bpm: 120, firstMs: 500, barsMs };
    expect(match(groove(song(120), 1, bar), groove(wandering, 1, bar), bar).sec).toBeCloseTo(0, 2);
  });
  it("says nothing about a file with hardly a hit in it", () => {
    expect(groove({ ms: [1, 2], amt: [1, 1], bpm: 120, firstMs: 0 }, 1, bar)).toBeNull();
    expect(match(groove(song(120), 1, bar), null, bar)).toEqual({ sec: 0, fit: 0 });
  });
  it("goes the short way round", () => {
    expect(drift(1.95, 0, 2)).toBeCloseTo(-0.05);
    expect(drift(0.05, 1.99, 2)).toBeCloseTo(0.06);
  });
});

describe("where a song comes in", () => {
  const parts = [{ bar: 0, bars: 8 }, { bar: 8, bars: 16 }, { bar: 24, bars: 8 }];
  const sounds = (b: number) => (b < 8 ? 0.1 : b < 24 ? 1 : 0.2);
  it("skips a dead intro and turns over with the driver", () => {
    expect(landing({ parts, bars: 32, phrase: 0, sounds })).toBe(8);
    expect(landing({ parts, bars: 32, phrase: 3, sounds })).toBe(11);
  });
  it("goes on to the next place that has it", () => {
    expect(landing({ parts, bars: 32, phrase: 0, sounds, after: 9 })).toBe(16);
    expect(landing({ parts, bars: 32, phrase: 0, sounds: () => 0 })).toBeNull();
  });
  it("counts phrases from the part", () => {
    expect(phraseAt([{ bar: 0, bars: 4 }, { bar: 4, bars: 20 }], 15)).toBe(3);
  });
});
