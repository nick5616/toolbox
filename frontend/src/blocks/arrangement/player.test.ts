import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardCore } from "../live-audio/core";
import { clip, lane, plan, pcm, insert } from "../live-audio/fixtures";
import type { Engine } from "../live-audio/engine";
import type { LiveState, SoundPlan } from "../live-audio/types";
import { DEBOUNCE_MS, LanePlayer } from "./player";
import { laneMatches, normalizePlan, stepPlan, stripsOf } from "./planDiff";

vi.mock("@/lib/api", () => ({ MediaService: { URLFor: async (p: string) => p } }));

function fake() {
  const calls: Array<[string, ...unknown[]]> = [];
  let report: ((s: LiveState) => void) | null = null;
  const note = (name: string) => (...args: unknown[]) => void calls.push([name, ...args]);
  const engine = {
    context: null,
    load: async (p: SoundPlan) => note("load")(p),
    update: async (p: SoundPlan) => note("update")(p),
    play: async (from?: number) => note("play")(from),
    stop: note("stop"),
    seek: note("seek"),
    set: note("set"),
    onState: (cb: (s: LiveState) => void) => {
      report = cb;
      return () => (report = null);
    },
    onError: () => () => {},
    levels: () => ({ rms: 0.5, peak: 0.6, low: 0, mid: 0, high: 0 }),
    dispose: async () => note("dispose")(),
  } as unknown as Engine;
  return {
    engine,
    calls,
    of: (name: string) => calls.filter((c) => c[0] === name),
    report: (sec: number) => report?.({ playing: true, sec, beat: 0, bpm: 120, latency: 0, load: 0, missing: 0 }),
  };
}

const lanes = (...ids: string[]) => plan(ids.map((id) => lane(id, [clip("a", 8)])), 16, { tempoBpm: 120 });

let f: ReturnType<typeof fake>;
let made: LanePlayer[] = [];
const player = (windowId = "w", engine = f) => {
  const p = new LanePlayer({ windowId, createEngine: async () => engine.engine, settle: async () => {} });
  made.push(p);
  return p;
};
beforeEach(() => {
  vi.useFakeTimers();
  f = fake();
});
afterEach(() => {
  for (const p of made) p.release();
  made = [];
  vi.useRealTimers();
});

describe("the plan diff", () => {
  it("introduces new lanes empty and keeps the ones that left", () => {
    const before = lanes("drums/a", "bass/b");
    const step = stepPlan(before, lanes("drums/a", "pad/c"), stripsOf(before));
    expect(step.prime!.lanes.map((l) => [l.id, l.clips.length])).toEqual([["drums/a", 1], ["pad/c", 0], ["bass/b", 0]]);
    expect(step.full.lanes.map((l) => [l.id, l.clips.length])).toEqual([["drums/a", 1], ["pad/c", 1], ["bass/b", 0]]);
  });
  it("bypasses devices on their way in and out", () => {
    const before = plan([lane("a", [], { inserts: [insert("old", "filter")] })], 4);
    const next = plan([lane("a", [], { inserts: [insert("new", "echo")] })], 4);
    const step = stepPlan(before, next, stripsOf(before));
    expect(step.prime!.lanes[0]!.inserts.map((i) => [i.id, i.off])).toEqual([["new", true], ["old", true]]);
    expect(step.full.lanes[0]!.inserts.map((i) => [i.id, i.off])).toEqual([["new", false], ["old", true]]);
    expect(stepPlan(next, next, stripsOf(next)).prime).toBeNull();
  });
  it("glides faders instead of jumping them", () => {
    const before = lanes("a");
    const next = { ...lanes("a") };
    next.lanes = [{ ...next.lanes[0]!, gainDb: -6 }];
    const strips = stripsOf(before);
    const step = stepPlan(before, next, strips);
    expect(step.sets).toEqual([{ target: "a", control: "gain", value: -6 }]);
    expect(step.full.lanes[0]!.gainDb).toBe(0);
    // Back again: the mixer is told, though the plan it holds never changed.
    expect(stepPlan(step.full, before, strips).sets).toEqual([{ target: "a", control: "gain", value: 0 }]);
  });
  it("takes the bindings' null lists", () => {
    const p = normalizePlan({ ...lanes("a"), lanes: null, events: null } as never);
    expect([p.lanes, p.events]).toEqual([[], []]);
  });
  it("matches a lane by id, part or source", () => {
    for (const key of ["drums/kit#2", "drums", "kit", "drums/kit"]) expect(laneMatches("drums/kit#2", key)).toBe(true);
    expect(laneMatches("drums/kit", "bass")).toBe(false);
  });
  it("changes a sounding mixer without a click", () => {
    // Real mixer: replace one tone lane by another mid-play and look at the steps between samples.
    const rate = 48000;
    const buffers = new Map(["a", "b"].map((id) => [id, pcm(id, 4, rate, (t) => 0.5 * Math.sin(2 * Math.PI * 220 * t))] as const));
    const core = new BoardCore(rate, {});
    const first = plan([lane("x", [clip("a", 4)])], 4);
    core.setPlan(first, buffers);
    core.play(0);
    const out: number[] = [];
    const run = (frames: number) => {
      const L = new Float32Array(frames);
      const R = new Float32Array(frames);
      core.process(L, R, frames);
      out.push(...L);
    };
    run(4800 + 37);
    const step = stepPlan(first, plan([lane("y", [clip("b", 4, { inSec: 0.00113 })])], 4), stripsOf(first));
    core.setPlan(step.prime!, buffers);
    run(1440); // the 30 ms the player waits
    core.setPlan(step.full, buffers);
    run(4800);
    let max = 0;
    let usual = 0;
    for (let i = 1; i < out.length; i++) {
      const d = Math.abs(out[i]! - out[i - 1]!);
      if (i < 4000 && i > 500) usual = Math.max(usual, d);
      if (i > 500) max = Math.max(max, d);
    }
    expect(usual).toBeGreaterThan(0);
    // A hard swap would step by up to 0.5. What is left is the mixer's own swap
    // ramp running a few frames past 1 (up to 7% of the level).
    expect(max).toBeLessThan(usual + 0.5 * 0.07);
  });
});

describe("LanePlayer", () => {
  it("makes nothing until something plays", async () => {
    const p = player();
    p.setPlan(lanes("a"));
    await vi.advanceTimersByTimeAsync(500);
    expect(f.calls).toEqual([]);
    expect(p.getState()).toMatchObject({ ready: true, bars: 8, tempoBpm: 120 });
    await p.play(2);
    expect(f.of("load")).toHaveLength(1);
    expect(f.of("play")).toEqual([["play", 4]]);
  });

  it("sends a run of changes once, and nothing for no change", async () => {
    const p = player();
    p.setPlan(lanes("a"));
    await p.play();
    p.setPlan(lanes("a", "b"));
    p.setPlan(lanes("a", "c"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 10);
    expect(f.of("update")).toHaveLength(2); // primed, then full
    p.setPlan(lanes("a", "c"));
    await vi.advanceTimersByTimeAsync(200);
    expect(f.of("update")).toHaveLength(2);
    // A drag that never rests is still heard.
    for (let i = 0; i < 20; i++) {
      p.setPlan(lanes("a", `n${i}`));
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(f.of("update").length).toBeGreaterThan(4);
  });

  it("follows the playhead and stops at the end", async () => {
    const p = player();
    p.setPlan(lanes("a"));
    const seen: number[] = [];
    p.subscribePlayhead((b) => seen.push(b));
    await p.play();
    await vi.advanceTimersByTimeAsync(300);
    f.report(3);
    expect(p.bar()).toBe(1.5);
    f.report(16);
    expect(p.getState().playing).toBe(false);
    expect(p.bar()).toBe(0);
    expect(seen).toContain(1.5);
  });

  it("loops a region and keeps the bar when the tempo changes", async () => {
    const p = player();
    p.setPlan(lanes("a"));
    await p.play();
    p.loop({ from: 2, to: 4 });
    expect(f.of("set")).toContainEqual(["set", "master", "loop", 4]);
    expect(f.of("seek").at(-1)).toEqual(["seek", 4]);
    p.setPlan({ ...lanes("a"), tempoBpm: 60 });
    await vi.advanceTimersByTimeAsync(100);
    expect(f.of("seek").at(-1)).toEqual(["seek", 8]);
    expect(f.of("set").at(-1)).toEqual(["set", "master", "loop", 8]);
  });

  it("mutes and solos at once, also lanes that come later", async () => {
    const p = player();
    p.setPlan(lanes("drums/kit"));
    p.setMute("drums", true);
    await p.play();
    expect(f.of("set")).toContainEqual(["set", "drums/kit", "mute", 1]);
    p.setSolo("bass/sub", true);
    p.setPlan(lanes("drums/kit", "bass/sub"));
    await vi.advanceTimersByTimeAsync(100);
    expect(f.of("set")).toContainEqual(["set", "bass/sub", "solo", 1]);
  });

  it("lets one player in a window sound at a time", async () => {
    const a = player("w");
    const other = fake();
    const b = player("w", other);
    const c = player("elsewhere", fake());
    for (const p of [a, b, c]) p.setPlan(lanes("a"));
    await a.play();
    await c.play();
    expect(a.getState().playing).toBe(true);
    await b.play();
    expect([a.getState().playing, b.getState().playing, c.getState().playing]).toEqual([false, true, true]);
  });

  it("previews eight seconds and goes back, or holds", async () => {
    const p = player();
    p.setPlan(lanes("main"));
    p.seek(3);
    await p.preview(lanes("print"), 1);
    expect(p.getState()).toMatchObject({ previewing: true, playing: true });
    await vi.advanceTimersByTimeAsync(300);
    f.report(10.5); // past bar 1 + 4 bars
    await vi.advanceTimersByTimeAsync(300);
    expect(p.getState()).toMatchObject({ previewing: false, playing: false });
    expect(p.bar()).toBe(3);
    expect((f.of("update").at(-1)![1] as SoundPlan).lanes.map((l) => l.id)).toEqual(["main"]);
    await p.preview(lanes("print"), 0);
    p.hold();
    expect(p.getState()).toMatchObject({ previewing: false, playing: true });
  });

  it("stays quiet with sound off, and gives the audio back", async () => {
    const p = player();
    p.setPlan(lanes("a"));
    p.setSoundOff(true);
    await p.play();
    expect(f.calls).toEqual([]);
    p.setSoundOff(false);
    await p.play();
    p.release();
    expect(f.of("dispose")).toHaveLength(1);
    expect(p.getState().playing).toBe(false);
    await p.play();
    expect(f.of("load")).toHaveLength(2);
  });

  it("says plainly when sound won't start", async () => {
    const p = new LanePlayer({ createEngine: async () => Promise.reject(new Error("Sound couldn't start")) });
    made.push(p);
    p.setPlan(lanes("a"));
    await p.play();
    expect(p.getState()).toMatchObject({ playing: false, error: "Sound couldn't start" });
  });
});
