import { describe, expect, it } from "vitest";
import { DEVICES } from "./registry";

// Jam's body devices: transparent at rest, audible when handled, the same every time.
const SR = 48000;
const IDS = ["squeeze", "smear", "shed", "lift"];

const source = (i: number) => 0.45 * Math.sin((i * 2 * Math.PI * 90) / SR) * Math.exp(-((i % 24000) / 9000)) + 0.12 * Math.sin((i * 2 * Math.PI * 1500) / SR);

/** `amount(sec)` turns the first knob; `at` fires the land trigger. */
function run(id: string, seconds: number, amount: (sec: number) => number, landAt = -1, block = 128) {
  const def = DEVICES.get(id)!;
  const d = def.create({ sampleRate: SR, seed: 5 });
  const total = Math.floor((seconds * SR) / block) * block;
  const L = new Float32Array(total);
  const dry = new Float32Array(total);
  const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });
  const b = { n: block, in: mk(), out: mk(), aux: [], p: new Float32Array(def.params.length), sec: 0, beat: 0, bpm: 120, playing: true, chord: [] };
  for (let f = 0; f < total; f += block) {
    for (let i = 0; i < block; i++) dry[f + i] = b.in.L[i] = b.in.R[i] = source(f + i);
    b.sec = f / SR;
    b.beat = b.sec * 2;
    b.p[0] = amount(b.sec);
    if (landAt >= 0 && f <= landAt * SR && landAt * SR < f + block) d.trigger?.("land", 1);
    d.process(b);
    L.set(b.out.L.subarray(0, block), f);
  }
  return { out: L, dry };
}

const rms = (a: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from * SR; i < to * SR; i++) s += a[i]! * a[i]!;
  return Math.sqrt(s / ((to - from) * SR));
};
const diff = (a: Float32Array, b: Float32Array, from: number, to: number) => rms(a.map((v, i) => v - b[i]!), from, to);

describe("the body's devices", () => {
  for (const id of IDS) {
    it(`${id}: at rest the sound passes untouched`, () => {
      const { out, dry } = run(id, 1, () => 0);
      expect(out).toEqual(dry.subarray(0, out.length));
    });
    it(`${id}: handled it changes, let go it comes back, and never clips or runs away`, () => {
      const { out, dry } = run(id, 4, (t) => (t > 0.5 && t < 2 ? 1 : 0));
      expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
      expect(diff(out, dry, 1, 2)).toBeGreaterThan(0.02);
      expect(diff(out, dry, 3.5, 4)).toBeLessThan(0.01);
    });
    it(`${id}: a replay is sample for sample the same`, () => {
      const move = (t: number) => Math.max(0, Math.sin(t * 2));
      expect(run(id, 2, move).out).toEqual(run(id, 2, move).out);
    });
  }
  it("lift takes the low end, and landing punches it back", () => {
    const up = run("lift", 2, () => 1);
    expect(rms(up.out, 1, 2)).toBeLessThan(rms(up.dry, 1, 2) * 0.75);
    const land = run("lift", 2, () => 0, 1.0);
    expect(rms(land.out, 1.0, 1.05)).toBeGreaterThan(rms(land.dry, 1.0, 1.05) * 1.1);
  });
});
