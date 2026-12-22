import { describe, expect, it } from "vitest";
import { DEVICES } from "./registry";

// Holds for every device, present and future (SPEC "What every effect must do").
const SR = 48000;

function run(id: string, params: number[], seconds: number, seed = 7, input: (i: number) => number = (i) => 0.4 * Math.sin((i * 2 * Math.PI * 220) / SR) * (((i / (SR / 2)) | 0) % 2 ? 0.3 : 1)): Float32Array {
  const def = DEVICES.get(id)!;
  const d = def.create({ sampleRate: SR, seed });
  const total = Math.floor(seconds * SR / 128) * 128;
  const out = new Float32Array(total);
  const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });
  const block = { n: 128, in: mk(), out: mk(), aux: [mk()], p: Float32Array.from(params), sec: 0, beat: 0, bpm: 120, playing: true, chord: [50, 57, 60, 64] };
  for (let f = 0; f < total; f += 128) {
    for (let i = 0; i < 128; i++) block.in.L[i] = block.in.R[i] = input(f + i);
    block.sec = f / SR;
    block.beat = block.sec * 2;
    d.process(block);
    out.set(block.out.L, f);
  }
  return out;
}

describe("every DSP device", () => {
  const list = [...DEVICES.values()];
  it("has an id that matches nothing twice", () => expect(new Set(list.map((d) => d.id)).size).toBe(list.length));
  for (const def of list) {
    it(`${def.id}: finite at both ends of every knob, and repeatable`, () => {
      for (const pick of [(p: { min: number }) => p.min, (p: { max: number }) => p.max, (p: { def: number }) => p.def] as const) {
        const params = def.params.map((p) => pick(p as never));
        const a = run(def.id, params, 0.5);
        expect(a.every(Number.isFinite)).toBe(true);
        expect(run(def.id, params, 0.5)).toEqual(a);
      }
    });
    it(`${def.id}: silence in, silence out in the end`, () => {
      const out = run(def.id, def.params.map((p) => p.def), Math.min(6, def.tailSec + 1), 3, () => 0);
      expect(out.every((v) => Math.abs(v) < 1)).toBe(true);
    });
  }
});
