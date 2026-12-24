import { describe, expect, it } from "vitest";
import { clip, lane, plan } from "./fixtures";
import { sharesFor, splitPlan } from "./split";
import { renderToArrays } from "./render";
import type { PcmBuffer, SoundLane } from "./types";

const tone = (hz: number): PcmBuffer => ({ id: `t${hz}`, sampleRate: 8000, frames: 8000, channels: [Int16Array.from({ length: 8000 }, (_, i) => Math.round(9000 * Math.sin((i * hz * 2 * Math.PI) / 8000)))] });
const under = (l: SoundLane, key: string): SoundLane => ({ ...l, duck: [{ key, db: -9, loHz: 0, hiHz: 0 }] });

describe("a render shared over workers", () => {
  it("gives every lane to one worker, with what it listens to", () => {
    const lanes = ["voice", "a", "b", "c", "d", "e"].map((id, i) => (i % 2 ? under(lane(id, [clip("t100", 1)]), "voice") : lane(id, [clip("t200", 1)])));
    const whole = plan(lanes, 1, { stems: true });
    expect(sharesFor({ ...whole, mix: false }, 16)).toBe(2);
    expect(sharesFor({ ...whole, mix: false }, 2)).toBe(1);
    const parts = splitPlan({ ...whole, mix: false }, 2);
    expect(parts.flatMap((p) => p.outputs.filter((o) => o >= 0)).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    for (const p of parts) for (const l of p.plan.lanes) for (const d of l.duck) expect(p.plan.lanes.some((x) => x.id === d.key)).toBe(true);
  });
  it("sounds the same as one worker doing it all", async () => {
    const lanes = [lane("voice", [clip("t300", 1)]), under(lane("a", [clip("t100", 1)]), "voice"), lane("b", [clip("t200", 1)]), under(lane("c", [clip("t200", 1)]), "voice")];
    const whole = { ...plan(lanes, 1, { stems: true }), mix: false, sampleRate: 8000 };
    const buffers = new Map([tone(100), tone(200), tone(300)].map((b) => [b.id, b]));
    const one = await renderToArrays(whole, buffers);
    for (const p of splitPlan(whole, 2)) {
      const part = await renderToArrays(p.plan, buffers);
      p.plan.lanes.forEach((l, i) => p.outputs[i]! >= 0 && expect(Array.from(part.stems[l.id]![0].slice(0, 8000))).toEqual(Array.from(one.stems[l.id]![0].slice(0, 8000))));
    }
  });
});
