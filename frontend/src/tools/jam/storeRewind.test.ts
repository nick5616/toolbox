/** A rewind through the one mixer: it goes quiet, comes back at the top, and a take renders the same. */
import { describe, expect, it } from "vitest";
import { BoardCore } from "@/blocks/live-audio/core";
import { loopSound } from "@/blocks/live-audio/fixtures";
import { renderToArrays } from "@/blocks/live-audio/render";
import type { LoggedEvent, PcmBuffer } from "@/blocks/live-audio/types";
import "./controls";
import { planOf, type Board } from "./storePlan";
import { backPlan } from "./storeRewind";

const SR = 48000;

describe("where a rewind lands", () => {
  const at = { now: 33.1, tempoBpm: 120, here: 33.1, songBarSec: 2, sections: [0, 8, 16, 24] };
  it("is the top of the part, a beat about half a bar on", () => {
    const p = backPlan(at);
    expect(p.at).toBeCloseTo(34.5, 9);
    // here at the landing is 34.5; the part began at 32
    expect(p.back).toBeCloseTo(2.5, 9);
    expect(p.brakeSec).toBeLessThan(p.at - at.now);
  });
  it("is 8 bars back without parts", () => {
    const p = backPlan({ ...at, sections: [], songBarSec: 0 });
    // a bar line, 8 bars before the one now playing
    expect(at.here + (p.at - at.now) - p.back).toBeCloseTo((16 - 8) * 2, 9);
  });
});

describe("a rewind in the mixer", () => {
  const board: Board = { channels: [{ id: "c1", name: "music", path: "m", side: "a", gainDb: -9, bpm: 120, firstMs: 0, durationMs: 16000 }], tempoBpm: 120, values: {}, chords: [], seed: 5 };
  const sounds = () => new Map<string, PcmBuffer>([["c1", loopSound("c1", 16, SR, 2, 110)]]);

  it("brakes to silence, restarts at full strength, and renders as it was played, twice over", async () => {
    const log: LoggedEvent[] = [];
    const core = new BoardCore(SR, { safety: true, onLog: (e) => log.push(e) });
    const plan = planOf(board);
    plan.seconds = 30;
    core.setPlan(plan, sounds());
    core.play();
    const frames = 14 * SR;
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    let done = 0;
    const run = (sec: number) => {
      const to = Math.min(frames, done + Math.round(sec * SR));
      while (done < to) {
        const n = Math.min(128, to - done);
        core.process(L.subarray(done), R.subarray(done), n);
        done += n;
      }
    };
    const rewind = () => {
      const p = backPlan({ now: core.position, tempoBpm: 120, here: core.position % 16, songBarSec: 2, sections: [0, 4] });
      core.set("master", "master/brake.off", 0);
      core.set("master", "master/brake.down", p.brakeSec);
      core.set("master", "master/brake.stop", 1);
      core.setAt(p.at, "master", "master/brake.stop", 0);
      core.setAt(p.at, "a", "jump", core.position + (p.at - core.position) - p.back);
      return p;
    };
    run(5.2);
    const first = rewind();
    run(first.at - 5.2 + 0.6);
    // hit again straight after it lands
    rewind();
    run(14);
    const rms = (from: number, sec: number) => {
      let sum = 0;
      for (let i = Math.round(from * SR); i < Math.round((from + sec) * SR); i++) sum += L[i]! * L[i]!;
      return Math.sqrt(sum / (sec * SR));
    };
    const before = rms(4, 1);
    expect(rms(first.at - 0.05, 0.04)).toBeLessThan(before * 0.1);
    expect(rms(first.at + 0.1, 0.4)).toBeGreaterThan(before * 0.6);
    const again = { ...plan, events: log.map((e) => ({ sec: e.session, target: e.target, control: e.control, value: e.value, glide: e.glide })), seconds: 30 };
    const r = await renderToArrays(again, sounds(), { safety: true });
    let worst = 0;
    for (let i = 0; i < frames - core.latency; i++) worst = Math.max(worst, Math.abs(L[i + core.latency]! - r.mix![0][i]!));
    expect(worst).toBe(0);
  }, 120_000);
});
