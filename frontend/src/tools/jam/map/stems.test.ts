/** A stem of one part must sound as that part did in the whole board. */
import { describe, expect, it } from "vitest";
import { loopSound } from "@/blocks/live-audio/fixtures";
import { renderToArrays } from "@/blocks/live-audio/render";
import type { PcmBuffer, SoundPlan } from "@/blocks/live-audio/types";
import "../bend";
import { planOf, type Board } from "../storePlan";
import { masterOnly, stemPlan } from "./stems";

const SR = 48000;
const board: Board = {
  channels: ["drums", "bass", "keys"].map((name, i) => ({ id: `c${i + 1}`, name, path: name, side: "a", gainDb: -9, bpm: 120, firstMs: 0, durationMs: 4000, role: name })),
  tempoBpm: 120,
  values: { "c2/groove": 1, "c2/groove.from": 0, "c2/groove.off": 0 },
  chords: [],
  seed: 3,
};
const sounds = new Map<string, PcmBuffer>(board.channels.map((c, i) => [c.id, loopSound(c.id, 4, SR, i + 1, 90 * (i + 2))]));
const render = (plan: SoundPlan) => renderToArrays(plan, sounds);
const base: SoundPlan = { ...planOf(board), seconds: 4, stems: true, mix: false, master: [] };

describe("stems", () => {
  it("keeps what a part's effects listen to and follows a solo", async () => {
    for (const events of [base.events, [...base.events, { sec: 1, target: "c3", control: "solo", value: 1, glide: 0.01 }]]) {
      const plan = { ...base, events };
      const all = await render(plan);
      const one = await render(stemPlan(plan, "c2"));
      let worst = 0;
      const [a] = all.stems.c2!;
      const [b] = one.stems.c2!;
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
      expect(worst).toBeLessThan(1e-4);
      expect(a.some((v) => Math.abs(v) > 0.001)).toBe(true);
    }
  });
  it("names what no stem can hold", () => {
    expect(masterOnly([{ target: "master", control: "tension" }, { target: "c1", control: "filter" }, { target: "master", control: "gain" }, { target: "master", control: "memory", off: true }])).toEqual(["tension"]);
  });
});
