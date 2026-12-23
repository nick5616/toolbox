import { describe, expect, it } from "vitest";
import def from "./dsp";

const SR = 16000;
const values = (set: Record<string, number>) => Float32Array.from(def.params.map((p) => set[p.id] ?? p.def));
const mk = () => ({ L: new Float32Array(128), R: new Float32Array(128) });

/** Plays one second of a tone, then silence; returns the RMS and peak of every second. */
function hold(minutes: number, set: Record<string, number>, fall: boolean) {
  const d = def.create({ sampleRate: SR, seed: 4 });
  const block = { n: 128, in: mk(), out: mk(), aux: [], p: values(set), sec: 0, beat: 0, bpm: 100, playing: true, chord: [] as number[] };
  if (fall) d.trigger!("fall", 1);
  const blocksPerSec = SR / 128;
  const rms: number[] = [];
  let peak = 0;
  for (let s = 0; s < minutes * 60; s++) {
    let sum = 0;
    for (let k = 0; k < blocksPerSec; k++) {
      for (let i = 0; i < 128; i++) block.in.L[i] = block.in.R[i] = s === 0 ? 0.5 * Math.sin((2 * Math.PI * 330 * (k * 128 + i)) / SR) : 0;
      block.sec = s + k / blocksPerSec;
      d.process(block);
      for (let i = 0; i < 128; i++) {
        const v = block.out.L[i]!;
        sum += v * v;
        peak = Math.max(peak, Math.abs(v), Math.abs(block.out.R[i]!));
      }
    }
    rms.push(Math.sqrt(sum / (blocksPerSec * 128)));
  }
  return { rms, peak };
}

describe("no far side", () => {
  it("says nothing before anything has been heard", () => {
    const d = def.create({ sampleRate: SR, seed: 1 });
    const block = { n: 128, in: mk(), out: mk(), aux: [], p: values({}), sec: 0, beat: 0, bpm: 100, playing: true, chord: [] };
    for (let k = 0; k < 400; k++) d.process(block);
    expect(Math.max(...block.out.L.map(Math.abs))).toBe(0);
  });

  it.each([
    ["as it comes, falling", {}, true],
    ["everything up, falling", { far: 1, sink: 200, memory: 1, dread: 1, light: 1, mix: 1 }, true],
    ["everything up, with a moment held", { far: 1, memory: 1, dread: 1, mix: 1, hold: 1 }, false],
    ["small and quiet", { far: 0, sink: 0, memory: 0, dread: 0.15, mix: 0.5 }, false],
  ])("held ten minutes, %s: never silent, never runs away", (_name, set, fall) => {
    const { rms, peak } = hold(10, set, fall);
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.min(...rms.slice(1))).toBeGreaterThan(0.002);
    expect(Math.max(...rms.slice(1))).toBeLessThan(0.6);
    // the last minute is no louder than the second: nothing is piling up
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    console.log(_name, "peak", peak.toFixed(3), "quietest", Math.min(...rms.slice(1)).toFixed(4), "loudest", Math.max(...rms.slice(1)).toFixed(3), "minute 1", mean(rms.slice(20, 80)).toFixed(4), "minute 10", mean(rms.slice(-60)).toFixed(4));
    expect(mean(rms.slice(-60))).toBeLessThan(mean(rms.slice(20, 80)) * 1.6 + 0.02);
  }, 400_000);
});
