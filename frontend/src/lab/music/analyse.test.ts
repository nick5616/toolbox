import { describe, expect, it } from "vitest";
import { beatGrid, buildSong, frames, HOP_HZ } from "./analyse";

/** Clicks at 120 BPM with the first beat 0.25 s in. */
function clicks(sr: number, seconds: number): Float32Array {
  const x = new Float32Array(sr * seconds);
  for (let t = 0.25; t < seconds - 0.1; t += 0.5) for (let i = 0; i < 400; i++) x[Math.floor(t * sr) + i] = Math.sin(i) * (1 - i / 400);
  return x;
}

describe("the lab's analysis", () => {
  it("finds a steady beat", () => {
    const g = beatGrid(frames(clicks(8000, 20), 8000, false).flux);
    expect(g.bpm).toBeCloseTo(120, 0);
    expect(g.first % 0.5).toBeCloseTo(0.25, 1);
  });
  it("follows a sung pitch", () => {
    const sr = 16000;
    const tone = Float32Array.from({ length: sr }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / sr) * 0.5);
    const p = frames(tone, sr, true).pitch[HOP_HZ / 2]!;
    expect(p).toBeCloseTo(Math.log2(220 / 90) / Math.log2(800 / 90), 1);
  });
  it("builds curves of the right length, silent where the stem is", () => {
    const song = buildSong("t", [{ kind: "drums", mono: clicks(8000, 16), sr: 8000 }, { kind: "bass", mono: new Float32Array(8000 * 16), sr: 8000 }], 1);
    expect(song.stems[0]!.energy.length).toBe(song.bars * 8);
    expect(Math.max(...song.stems[1]!.energy)).toBe(0);
    expect(song.stems[0]!.onsets.length).toBeGreaterThan(20);
  });
});
