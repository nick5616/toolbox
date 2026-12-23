import { describe, expect, it } from "vitest";
import { clip, lane, pcm, plan } from "./fixtures";
import { renderToArrays } from "./render";
import type { PcmBuffer } from "./types";

const SR = 48000;
/** Clicks on every eighth at 120 BPM over a quiet tone. */
const sounds = () =>
  new Map<string, PcmBuffer>([
    ["k", pcm("k", 4, SR, (t) => (t % 0.25 < 0.004 ? 0.8 * Math.exp(-(t % 0.25) * 600) : 0))],
    ["tone", pcm("tone", 4, SR, (t) => 0.5 * Math.sin(2 * Math.PI * 220 * t))],
  ]);
const swung = (id: string, swing: number) => plan([{ ...lane(id, [clip(id, 4)]), swing, swingSlice: 0.25 }], 4);
const attacks = (x: Float32Array) => {
  const out: number[] = [];
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i]!) > 0.4 && (!out.length || i / SR - out[out.length - 1]! > 0.05)) out.push(i / SR);
  return out;
};

describe("swing", () => {
  it("moves the off eighths late and nothing else, once each", async () => {
    const late = 0.25 / 3;
    const got = attacks((await renderToArrays(swung("k", late), sounds())).mix![0]);
    expect(got).toHaveLength(16);
    got.forEach((t, k) => expect(Math.abs(t - k * 0.25 - (k % 2 ? late : 0))).toBeLessThan(0.0005));
  });

  it("joins without a click, and straight is untouched", async () => {
    const x = (await renderToArrays(swung("tone", 0.06), sounds())).mix![0];
    let step = 0;
    for (let i = 1; i < x.length - SR * 0.01; i++) step = Math.max(step, Math.abs(x[i]! - x[i - 1]!));
    expect(step).toBeLessThan(0.02); // the tone alone steps 0.0144
    const plain = (await renderToArrays(plan([lane("tone", [clip("tone", 4)])], 4), sounds())).mix![0];
    expect((await renderToArrays(swung("tone", 0), sounds())).mix![0]).toEqual(plain);
  });
});
