import { describe, expect, it } from "vitest";
import def from "./dsp";
import { BOX_W, HIT, MUZZLE, newTrace, secondsPerUnit, trace } from "./trace";

const SR = 48000;
const ids = def.params.map((p) => p.id);
const values = (set: Record<string, number>) => Float32Array.from(def.params.map((p) => set[p.id] ?? p.def));

function run(seconds: number, bpm: number, params: (sec: number) => Float32Array, input: (i: number) => number): Float32Array {
  const d = def.create({ sampleRate: SR, seed: 2 });
  const total = Math.round((seconds * SR) / 128) * 128;
  const out = new Float32Array(total);
  const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });
  const block = { n: 128, in: mk(), out: mk(), aux: [], p: params(0), sec: 0, beat: 0, bpm, playing: true, chord: [] };
  for (let f = 0; f < total; f += 128) {
    for (let i = 0; i < 128; i++) block.in.L[i] = block.in.R[i] = input(f + i);
    block.sec = f / SR;
    block.p = params(block.sec);
    d.process(block);
    out.set(block.out.L, f);
  }
  return out;
}

// straight across the box, mirrors flat and out of the way, prism in a corner
const straight = { aim: 0, height: 0.5, turn1: 0, turn2: 0, turn3: 0, prismX: 0.9, prismY: 0, size: 1, bounces: 1, gloss: 0.6, heat: 0, snap: 0 };

describe("laser box", () => {
  it("knows its knobs", () => expect(ids).toContain("size"));

  it.each([120, 90, 171])("a path one beat long echoes after one beat within 1 ms at %i BPM", (bpm) => {
    const t = trace({ aim: 0, height: 0.5, turn: [0, 0, 0], prismX: 0.9, prismY: 0, bounces: 1, gloss: 0.6 }, 99, newTrace());
    expect(t.nHits).toBe(1);
    expect(t.hits[2]).toBeCloseTo(BOX_W - MUZZLE, 5);
    expect(t.hits[2]! * secondsPerUnit(1, bpm)).toBeCloseTo(60 / bpm, 5);
    const out = run(1.2, bpm, () => values(straight), (i) => (i < 8 ? 0.6 : 0));
    let at = 0;
    let peak = 0;
    for (let i = SR / 20; i < out.length; i++)
      if (Math.abs(out[i]!) > peak) {
        peak = Math.abs(out[i]!);
        at = i;
      }
    expect(peak).toBeGreaterThan(0.02);
    expect(Math.abs(at / SR - 60 / bpm)).toBeLessThan(0.001);
  });

  it("has far more than 18 echoes to give", () => {
    let most = 0;
    for (let aim = -60; aim <= 60; aim += 3) {
      const t = trace({ aim, height: 0.72, turn: [40, 148, 150], prismX: 0.37, prismY: 0.4, bounces: 64, gloss: 1 }, 99, newTrace());
      most = Math.max(most, t.nHits);
      for (let i = 0; i < t.nHits; i++) expect(t.hits[i * HIT]! >= -1e-3 && t.hits[i * HIT]! <= BOX_W + 1e-3).toBe(true);
    }
    expect(most).toBeGreaterThan(100);
  });

  it("moves its mirrors without a click or a zipper", () => {
    const sine = (i: number) => 0.3 * Math.sin((i * 2 * Math.PI * 220) / SR);
    const step = (x: Float32Array) => {
      let m = 0;
      for (let i = SR; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
      return m;
    };
    const still = run(4, 120, () => values({ bounces: 24, snap: 0 }), sine);
    const moving = run(4, 120, (s) => values({ bounces: 24, snap: 0, turn1: (40 + s * 35) % 180, turn2: 148 - s * 20, prismY: 0.3 + 0.1 * s, aim: -23 + s * 6, size: 0.75 + s * 0.1 }), sine);
    // a sine can only get steeper by jumping; a jump of any size would show
    expect(step(moving)).toBeLessThan(step(still) * 1.6 + 0.01);
  });
});
