import { expect, it } from "vitest";
import def from "./dsp";

it("the mouth moves with the sound, even a loud one: open on each burst, closing between", () => {
  const sr = 16000;
  const d = def.create({ sampleRate: sr, seed: 1 });
  const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });
  const block = { n: 128, in: mk(), out: mk(), aux: [], p: Float32Array.from(def.params.map((p) => p.def)), sec: 0, beat: 0, bpm: 170, playing: true, chord: [] };
  const meters = new Float32Array(def.meters!.length);
  let lo = 1;
  let hi = 0;
  for (let k = 0; k < 500; k++) {
    for (let i = 0; i < 128; i++) {
      const t = (k * 128 + i) / sr;
      // a loud bed with louder syllables on it, like a mastered song
      block.in.L[i] = block.in.R[i] = (t % 0.35 < 0.12 ? 0.7 : 0.15) * Math.sin(2 * Math.PI * 300 * t);
    }
    d.process(block);
    if (k % 2 === 0) {
      d.meter!(meters);
      if (k > 100) {
        lo = Math.min(lo, meters[10]!);
        hi = Math.max(hi, meters[10]!);
      }
    }
  }
  expect(hi).toBeGreaterThan(0.6);
  expect(lo).toBeLessThan(0.25);
});
