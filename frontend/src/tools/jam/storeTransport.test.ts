/** Jam's idea of where the playheads are, against the mixer's own. */
import { describe, expect, it } from "vitest";
import { BoardCore } from "@/blocks/live-audio/core";
import type { LoggedEvent, SoundPlan } from "@/blocks/live-audio/types";
import { follow, Odometer, Replay, restClocks, sidePos } from "./storeTransport";

const SR = 48000;
const empty: SoundPlan = { version: 1, sampleRate: SR, seconds: 600, tempoBpm: 120, buffers: [], lanes: [], master: [], events: [], seed: 1, stems: false, mix: true, dry: false, chords: [] };
type Heads = { master: { pos: number }; sides: Map<string, { t: { pos: number } }> };

/** [seconds, target, control, value] */
/** How far apart, counting the two ends of a loop as one place (the mixer wraps at its next block). */
const apart = (a: number, b: number, len: number) => Math.min(Math.abs(a - b), len > 0 ? Math.abs(Math.abs(a - b) - len) : Infinity);
const script: Array<[number, string, string, number]> = [
  [1, "a", "jump", 9],
  [2, "a", "loop", 1],
  [5.5, "master", "loop", 2],
  [9.25, "a", "jump", 30],
  [11, "a", "loop", 0],
  [12, "master", "loop", 0],
  [13, "b", "loop", 0.5],
  [14, "master", "jump", 4],
  [15.07, "b", "loop", 0],
];

function run(each: (core: BoardCore, at: number) => void, core: BoardCore, until: number) {
  const n = 480;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let f = 0; f < until * SR; f += n) {
    each(core, f / SR);
    core.process(L, R, n);
  }
}

describe("playheads", () => {
  it("follows the mixer through side and master loops and jumps", () => {
    let clocks = restClocks();
    const travel = new Odometer();
    const core = new BoardCore(SR, { onLog: (e: LoggedEvent) => (clocks = follow(clocks, e.target, e.control, e.value, travel.apply(e.target, e.control, e.value, e.sec))) });
    core.setPlan(empty, new Map());
    core.play(0);
    let next = 0;
    let checked = 0;
    run(
      (c, at) => {
        const heads = c as unknown as Heads;
        if (at > 0.1) {
          const gone = travel.see(heads.master.pos);
          for (const side of ["a", "b"] as const) expect(apart(sidePos(clocks[side], gone), heads.sides.get(side)!.t.pos, clocks[side].loopLen), `${side} at ${at}`).toBeLessThan(0.005);
          checked++;
        }
        while (next < script.length && script[next]![0] <= at + 1e-9) {
          const [, t, k, v] = script[next++]!;
          c.set(t, k, v);
        }
      },
      core,
      17,
    );
    expect(checked).toBeGreaterThan(1000);
  });

  it("works out a replayed take's playheads the same way", () => {
    const events = script.map(([sec, target, control, value]) => ({ sec, target, control, value }));
    const replay = new Replay(events);
    let clocks = restClocks();
    const core = new BoardCore(SR, {});
    core.setPlan({ ...empty, events: events.map((e) => ({ ...e, glide: 0.01 })) }, new Map());
    core.play(0);
    run(
      (c, at) => {
        replay.advance(at, (e, master) => (clocks = follow(clocks, e.target, e.control, e.value, master)), () => false);
        const heads = c as unknown as Heads;
        // one block either side of an event, the two may not have changed yet
        if (at > 0.1 && !events.some((e) => Math.abs(e.sec - at) < 0.02)) {
          expect(apart(replay.master, heads.master.pos, 2), `master at ${at}`).toBeLessThan(0.05);
          for (const side of ["a", "b"] as const) expect(apart(sidePos(clocks[side], replay.travelled), heads.sides.get(side)!.t.pos, clocks[side].loopLen), `${side} at ${at}`).toBeLessThan(0.05);
        }
      },
      core,
      17,
    );
  });

  it("leaves alone what was taken over by hand", () => {
    const seen: string[] = [];
    new Replay([{ sec: 0, target: "a", control: "jump", value: 1 }, { sec: 2, target: "a", control: "jump", value: 9 }]).advance(3, (e) => seen.push(`${e.value}`), () => true);
    expect(seen).toEqual(["1"]);
  });
});
