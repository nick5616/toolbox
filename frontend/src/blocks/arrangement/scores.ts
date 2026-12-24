/**
 * Dev only: generated scores for the gallery and the tests. Bodies are what
 * arrange.prepare heard in generated sounds (blocks/bodies/fixtures.json).
 */
import type * as Arrange from "@bindings/core/arrange";
import data from "../bodies/fixtures.json";
import type { Block, Break, Score, Source } from "./model";

const fixtures = data as unknown as Record<string, Arrange.Body>;

export function makeSource(id: string, name: string, role: string, bars = 4): Source {
  return {
    id, path: `/fix/${id}.wav`, name, group: "", role: role as Source["role"], lane: "", bars,
    grid: { bpm: 120, firstMs: 0, steady: true, barsMs: [], confirmed: true, confidence: 1, medianErrMs: 0, problem: "" },
    key: "D minor", shift: 0, voice: "", tone: 0, leaveAs: false, swing: 0, swingGrid: 0, friends: [],
  };
}

export function makeBlock(id: string, source: string, bar: number, bars: number, patch: Partial<Block> = {}): Block {
  return {
    id, source, bar, bars, offset: 0, loop: bars > 4, loopBars: 0, gainDb: 0, gain: [], bloom: [], stage: "" as Block["stage"], speed: 1,
    reverse: false, shift: 0, fadeIn: 0, fadeOut: 0, moves: [], effects: [], onPurpose: [], section: "", lane: "", muted: false, seed: 1,
    ...patch,
  };
}

const move = (id: string, kind: string, at: number, bars: number, amount = 0.8) => ({ id, kind: kind as Arrange.MoveKind, at, bars, amount, params: { div: 8 }, ref: "", seed: 1 });
const sections = (names: Array<[string, number]>) => {
  let bar = 0;
  return names.map(([name, bars], i) => {
    const s = { id: `s${i}`, name, bar, bars, color: "" };
    bar += bars;
    return s;
  });
};
const score = (sources: Source[], blocks: Block[], secs: Score["sections"], bars: number): Score => ({
  tempoBpm: 120, bars, key: "D minor", sources, blocks, sections: secs, onPurpose: [], finish: "", seed: 7,
});

export interface Demo {
  score: Score;
  bodies: Record<string, Arrange.Body | undefined>;
  breaks: Break[];
  locked: string[];
}

export function tiny(): Demo {
  const sources = [makeSource("drums", "kit loop", "drums"), makeSource("pad", "warm pad", "texture")];
  return {
    score: score(sources, [makeBlock("d1", "drums", 0, 8), makeBlock("p1", "pad", 2, 4, { fadeIn: 1, fadeOut: 1 })], sections([["Loop", 8]]), 8),
    bodies: { drums: fixtures.drums, pad: fixtures.pad },
    breaks: [],
    locked: [],
  };
}

export function normal(): Demo {
  const list: Array<[string, string, string, string]> = [
    ["voice", "topline take 3", "lead-vocal", "voice"],
    ["drums", "broken kit", "drums", "drums"],
    ["hats", "hats 8ths", "drums", "hats"],
    ["bass", "round bass", "bass", "bass"],
    ["chords", "glass chords", "music", "chords"],
    ["lead", "whistle lead", "lead", "lead"],
    ["pad", "warm pad", "texture", "pad"],
    ["riser", "tin riser", "fx", "riser"],
  ];
  const sources = list.map(([id, name, role]) => makeSource(id, name, role, id === "riser" ? 2 : 4));
  const bodies: Demo["bodies"] = Object.fromEntries(list.map(([id, , , f]) => [id, fixtures[f]]));
  const blocks: Block[] = [
    makeBlock("v1", "voice", 8, 8, { gain: [{ at: 0, v: 0 }, { at: 6, v: 0 }, { at: 8, v: -12 }] }),
    makeBlock("v2", "voice", 24, 8, { shift: 2 }),
    makeBlock("d1", "drums", 4, 4, { fadeIn: 2 }),
    makeBlock("d2", "drums", 8, 8, { moves: [move("m1", "stutter", 7, 1)] }),
    makeBlock("d3", "drums", 16, 8, { muted: true }),
    makeBlock("d4", "drums", 24, 12),
    makeBlock("h1", "hats", 8, 16, { speed: 2 }),
    makeBlock("h2", "hats", 24, 8, { bloom: [{ at: 0, v: 3 }, { at: 8, v: 1 }] }),
    makeBlock("b1", "bass", 8, 8),
    makeBlock("b2", "bass", 17, 7, { moves: [move("m2", "filter-build", 3, 4)] }),
    makeBlock("b3", "bass", 24, 12, { gainDb: -3 }),
    makeBlock("c1", "chords", 0, 16, { bloom: [{ at: 0, v: 0 }, { at: 4, v: 1 }, { at: 8, v: 2 }, { at: 12, v: 3 }], fadeIn: 1 }),
    makeBlock("c2", "chords", 16, 8, { stage: "pressed" as Block["stage"] }),
    makeBlock("c3", "chords", 24, 8, { effects: [{ id: "e1", effect: "geode", preset: "", at: 4, bars: 0, params: {}, curves: {}, seed: 1 }] }),
    makeBlock("l1", "lead", 20, 4, { reverse: true }),
    makeBlock("l2", "lead", 28, 8),
    makeBlock("p1", "pad", 0, 8, { fadeIn: 4 }),
    makeBlock("p2", "pad", 16, 8, { fadeOut: 2 }),
    makeBlock("p3", "pad", 32, 8, { fadeOut: 8 }),
    makeBlock("r1", "riser", 6, 2),
    makeBlock("r2", "riser", 22, 2),
  ];
  return {
    score: score(sources, blocks, sections([["Fog", 8], ["Verse", 8], ["Hollow", 8], ["Return", 8], ["Ash", 8]]), 40),
    bodies,
    breaks: [
      { promise: "words", bar: 16, blocks: ["v1"], message: "The vocal is cut in the middle of a word." },
      { promise: "low-end", bar: 24, blocks: ["b3", "d4"], message: "Two basses at once: the kit has one too." },
    ],
    locked: ["pad"],
  };
}

/** 40 lanes and `count` blocks, for speed. */
export function big(lanes = 40, count = 400): Demo {
  const roles = ["lead-vocal", "backing-vocal", "drums", "bass", "music", "lead", "texture", "fx"];
  const names = ["voice", "voice", "drums", "bass", "chords", "lead", "pad", "riser"];
  const sources = Array.from({ length: lanes }, (_, i) => makeSource(`s${i}`, `sound ${i + 1}`, roles[i % 8]!));
  const bodies: Demo["bodies"] = Object.fromEntries(sources.map((s, i) => [s.id, fixtures[names[i % 8]!]]));
  const per = Math.ceil(count / lanes);
  const blocks = Array.from({ length: count }, (_, i) => {
    const lane = i % lanes;
    const k = Math.floor(i / lanes);
    return makeBlock(`k${i}`, `s${lane}`, k * 8 + (lane % 4), 4 + (lane % 3) * 2, k % 4 === 1 ? { fadeIn: 1, gainDb: -4 } : {});
  });
  return { score: score(sources, blocks, sections(Array.from({ length: per }, (_, i) => [`Part ${i + 1}`, 8] as [string, number])), per * 8 + 8), bodies, breaks: [], locked: [] };
}
