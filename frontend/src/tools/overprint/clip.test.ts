import { describe, expect, it } from "vitest";
import type { PressPrint } from "@/blocks/looks/press";
import { bestStretch, clampStretch, clipSpec, LONGEST, printBarsOf, SHORTEST, timingOf, type ClipInput } from "./clip";
import { ownBarAt, type Block, type Doc, type Print } from "./model";

// 120 bpm: a bar is two seconds
const grid = { bpm: 120, firstMs: 0, steady: true, barsMs: [] };
const song = (id: string) => ({
  id,
  name: id.toUpperCase(),
  grid,
  tracks: [
    { id: `${id}v`, role: "lead-vocal", path: `${id}v.wav`, offsetMs: 0 },
    { id: `${id}d`, role: "drums", path: `${id}d.wav`, offsetMs: 0 },
  ],
});
const doc = { groups: [song("a"), song("b")] } as unknown as Doc;
const block = (source: string, bar: number, bars: number, more: Partial<Block> = {}) => ({ id: `${source}${bar}`, source, bar, bars, offset: 0, speed: 1, reverse: false, loop: false, loopBars: 0, muted: false, ...more }) as unknown as Block;
const section = (name: string, bar: number, color = "") => ({ id: name, name, bar, bars: 8, color });
const print = {
  id: "p",
  name: "p",
  bpm: 120,
  bars: 40,
  bestBar: 17,
  sections: [section("Intro", 0), section("Verse", 8), section("Chorus", 16, "pink"), section("Verse 2", 24), section("Outro", 32)],
  blocks: [block("ad", 0, 40), block("av", 8, 32, { offset: 8 })],
} as unknown as Print;

describe("the stretch of a clip", () => {
  it("lasts between the shortest and the longest, keeping the end that was moved", () => {
    expect(clampStretch(print, { from: 0, to: 40 }, "to")).toEqual({ from: 0, to: LONGEST / 2 });
    expect(clampStretch(print, { from: 0, to: 40 }, "from")).toEqual({ from: 40 - LONGEST / 2, to: 40 });
    expect(clampStretch(print, { from: 38, to: 39 })).toEqual({ from: 40 - SHORTEST / 2, to: 40 });
  });
  it("starts at the sung chorus", () => {
    expect(bestStretch(doc, print).from).toBe(16);
  });
  it("counts whole frames", () => {
    expect(timingOf(print, { from: 16, to: 24 }, 30)).toEqual({ from: 32, frames: 480 });
  });
});

describe("where a block reads a bar of its song", () => {
  it("is the other way round from ownBarAt, loops too", () => {
    for (const b of [block("av", 4, 8, { offset: 2 }), block("av", 4, 16, { offset: 2, loop: true, loopBars: 4 }), block("av", 4, 8, { speed: 2 })]) {
      const at = printBarsOf(b, 5, 1, 64);
      expect(at.length).toBeGreaterThan(0);
      for (const t of at) expect(ownBarAt(b, t, 1, 64)).toBeCloseTo(5);
    }
    expect(printBarsOf(block("av", 4, 16, { offset: 2, loop: true, loopBars: 4 }), 5, 1, 64)).toEqual([7, 11, 15, 19]);
    expect(printBarsOf(block("av", 4, 8, { reverse: true }), 1, 1, 64)).toEqual([]);
  });
});

describe("a clip's spec", () => {
  const press = { id: "p", seed: 1, layout: "round", angle: 0, groups: [{ id: "a/x", ink: 0, lanes: [] }] } as unknown as PressPrint;
  const input = (words: ClipInput["words"], hits: ClipInput["hits"] = new Map()): ClipInput => ({ doc, print, press, studies: new Map(), hits, words, stretch: { from: 16, to: 24 }, style: "paper", width: 1080, height: 1920, fps: 30, name: "p" });
  // the voice block starts its song's bar 8 at print bar 8, so song ms and print seconds agree
  const word = (text: string, at: number) => ({ text, startMs: at * 1000, endMs: at * 1000 + 300 });

  it("keeps a phrase whole when the clip begins inside it, and leaves out what was over", () => {
    const words = { "av.wav": [word("gone", 20), word(" say", 31.6), word("it", 32.2), word("twice", 32.8), word("later", 40)] };
    const lines = clipSpec(input(words)).lines;
    expect(lines.map((l) => l.words.map((w) => w.text))).toEqual([["say", "it", "twice"], ["later"]]);
    expect(lines[0]!.words[0]!.at).toBe(0);
    expect(lines[0]!.words[1]!.at).toBeCloseTo(0.2);
    expect(lines[1]!.at).toBeCloseTo(8);
  });
  it("takes its hits from the drums, one at a time", () => {
    const hits = new Map([["a", [{ ms: 33000, strength: 0.6 }, { ms: 33100, strength: 0.9 }, { ms: 34000, strength: 0.1 }, { ms: 35000, strength: 1 }, { ms: 60000, strength: 1 }]]]);
    expect(clipSpec(input({}, hits)).kicks).toEqual([{ at: 1.1, amt: 0.9 }, { at: 3, amt: 1 }]);
  });
});
