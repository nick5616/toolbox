/** The whole board through the one mixer: every control, played and rendered again. */
import { describe, expect, it } from "vitest";
import { BoardCore } from "@/blocks/live-audio/core";
import { loopSound } from "@/blocks/live-audio/fixtures";
import { renderToArrays } from "@/blocks/live-audio/render";
import type { LoggedEvent, PcmBuffer, SoundPlan } from "@/blocks/live-audio/types";
import { control, controls, controlsOn, engineControl, placeOf } from "./controls";
import { controlTable, planOf, targetsOf, type Board } from "./storePlan";
import { sectionsOf } from "./storeSections";
import { follow, Odometer, restClocks, sidePos } from "./storeTransport";

const SR = 48000;
const names = ["drums", "bass", "music", "vocals"];
const board: Board = {
  channels: names.map((name, i) => ({ id: `c${i + 1}`, name, path: name, side: i < 2 ? "a" : "b", gainDb: -9, bpm: 120, firstMs: 0, durationMs: 8000, role: name })),
  tempoBpm: 120,
  values: {},
  chords: [{ sec: 0, notes: [50, 57, 60, 65] }],
  seed: 11,
};
const sounds = () => new Map<string, PcmBuffer>(board.channels.map((c, i) => [c.id, loopSound(c.id, 8, SR, i + 1, 90 * (i + 1.5))]));

type Act = (core: BoardCore) => void;

/** Every control of every place, touched once, spread over the performance. */
function script(seconds: number): Array<[number, Act]> {
  const touches: Array<{ target: string; id: string }> = [];
  const seen = new Set<string>();
  for (const target of ["c1", "c4", "c3", "a", "b", "master", "c2"]) {
    for (const def of controlsOn(placeOf(target))) {
      if (def.id === "play" || def.id.endsWith(".off")) continue;
      // One channel each is enough for most; all of them are touched somewhere.
      const key = `${placeOf(target)}/${def.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      touches.push({ target, id: def.id });
    }
  }
  const out: Array<[number, Act]> = [];
  const span = seconds - 12;
  touches.forEach(({ target, id }, i) => {
    const def = control(id)!;
    const at = 1 + (span * i) / touches.length;
    const frame = Math.round(at * SR);
    let v = def.kind === "switch" ? 1 : def.min + (def.max - def.min) * (0.2 + 0.6 * ((i * 0.381) % 1));
    if (id === "jump") v = 3 + (i % 3);
    if (id === "loop") v = 1;
    if (id === "gain") v = -6;
    if (id === "tempo") v = 1.06;
    if (id === "groove") v = 0.9;
    const send = (core: BoardCore, value: number, when?: number) => {
      const e = engineControl(def, target);
      if (when === undefined) core.set(e.target, e.control, value);
      else core.setAt(when, e.target, e.control, value);
    };
    out.push([
      frame,
      (core) => {
        const off = def.insert?.off ? control(`${def.insert.id}.off`) : undefined;
        if (off) core.set(target, engineControl(off, target).control, 0);
        send(core, v);
      },
    ]);
    // Let go of what would silence or derail the rest, some on the beat.
    if (["mute", "solo", "loop", "freeze.hold", "trade", "xfade", "gain", "brake"].includes(id)) out.push([frame + 2 * SR, (core) => send(core, id === "xfade" || id === "gain" ? 0 : 0, i % 2 ? Math.ceil(core.position * 2) / 2 : undefined)]);
    if (id === "tension") out.push([frame + SR, (core) => core.setAt(Math.ceil(core.position / 2) * 2, "master", engineControl(def, "master").control, 0)]);
    if (id === "tempo") out.push([frame + 2 * SR, (core) => send(core, 1)]);
  });
  out.push([Math.round((seconds - 9) * SR), (core) => core.stop()]);
  out.push([Math.round((seconds - 8) * SR), (core) => core.play()]);
  return out.sort((a, b) => a[0] - b[0]);
}

function perform(plan: SoundPlan, buffers: Map<string, PcmBuffer>, seconds: number) {
  const log: LoggedEvent[] = [];
  const core = new BoardCore(SR, { safety: true, onLog: (e) => log.push(e) });
  core.setPlan(plan, buffers);
  core.play();
  const frames = Math.round(seconds * SR);
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  const acts = script(seconds);
  const chunks = [128, 61, 512, 128, 1, 300];
  let at = 0;
  let next = 0;
  for (let k = 0; at < frames; k++) {
    let n = Math.min(chunks[k % chunks.length]!, frames - at);
    while (next < acts.length && acts[next]![0] <= at) acts[next++]![1](core);
    n = Math.max(1, n);
    core.process(L.subarray(at), R.subarray(at), n);
    at += n;
  }
  return { L, R, log, core };
}

describe("the board", () => {
  it("has a device or a place for every control", () => {
    const plan = planOf(board);
    const inserts = new Set([...plan.lanes.flatMap((l) => l.inserts.map((i) => i.id)), ...plan.master.map((i) => i.id)]);
    for (const target of targetsOf(board)) {
      for (const def of controlsOn(placeOf(target))) {
        const spec = def.insert;
        if (!spec) continue;
        if (spec.fan) expect([...inserts].some((i) => i.endsWith(`/${spec.id}`))).toBe(true);
        else expect(inserts).toContain(`${target}/${spec.id}`);
      }
    }
    expect(plan.lanes[0]!.inserts.map((i) => i.device)).toEqual(["groove-steal", "density", "eq3", "filter", "trade", "geode", "echo"]);
    expect(plan.master.map((i) => i.device)).toEqual(["filter", "geode", "echo", "tension", "freeze", "memory", "tape"]);
    expect(plan.master.find((i) => i.device === "tension")!.aux).toEqual(["c1"]);
    expect(plan.lanes[2]!.inserts.find((i) => i.device === "trade")!.params.side).toBe(1);
    expect(controlTable(board).every((c) => c.engine !== "")).toBe(true);
    expect(controls().filter((c) => c.morph && (c.family === "time" && c.id !== "groove" && c.id !== "groove.from" && c.id !== "density"))).toEqual([]);
  });

  it("renders a minute using every control exactly as it was played", async () => {
    const seconds = 60;
    const plan = planOf(board);
    plan.seconds = seconds;
    const live = perform(plan, sounds(), seconds);
    const touched = new Set(live.log.map((e) => e.control));
    for (const target of targetsOf(board)) {
      for (const def of controlsOn(placeOf(target))) {
        const e = engineControl(def, target);
        if (def.id === "play" || def.hidden || target === "c2" || target === "c3" || target === "c4" || target === "b") continue;
        expect(touched, def.id).toContain(e.control);
      }
    }
    const again = { ...plan, events: live.log.map((e) => ({ sec: e.session, target: e.target, control: e.control, value: e.value, glide: e.glide })) };
    const r = await renderToArrays(again, sounds(), { safety: true });
    const latency = live.core.latency;
    let worst = 0;
    let loud = 0;
    for (let i = 0; i < live.L.length - latency; i++) {
      worst = Math.max(worst, Math.abs(live.L[i + latency]! - r.mix![0][i]!), Math.abs(live.R[i + latency]! - r.mix![1][i]!));
      loud = Math.max(loud, Math.abs(live.L[i]!));
    }
    expect(loud).toBeGreaterThan(0.1);
    expect(worst).toBe(0);
  }, 180_000);

  it("keeps a knob where it was through stop and play", () => {
    const core = new BoardCore(SR);
    const plan = planOf(board);
    core.setPlan(plan, sounds());
    core.play();
    core.set("c1", "c1/filter.amount", -0.6);
    const L = new Float32Array(4800);
    core.process(L, L.slice(), 4800);
    core.stop();
    core.process(L, L.slice(), 4800);
    core.play();
    core.process(L, L.slice(), 4800);
    expect(core.insert("c1/filter")!.value("amount")).toBeCloseTo(-0.6, 5);
  });
});

describe("side playheads", () => {
  it("follows a side's jumps and loops as the mixer makes them", () => {
    // The mixer's own log, against how far the master has travelled.
    const travel = new Odometer();
    const core = new BoardCore(SR, { onLog: (e) => (clocks = follow(clocks, e.target, e.control, e.value, travel.apply(e.target, e.control, e.value, e.sec))) });
    let clocks = restClocks();
    core.setPlan(planOf(board), sounds());
    core.play();
    const L = new Float32Array(SR);
    const run = (sec: number) => {
      for (let i = 0; i < sec * 10; i++) core.process(L, L.slice(), 4800);
    };
    run(1);
    core.set("a", "jump", 5);
    run(1);
    expect(sidePos(clocks.a, travel.see(core.position))).toBeCloseTo(6, 3);
    core.set("a", "loop", 0.5);
    run(1.3);
    expect(sidePos(clocks.a, travel.see(core.position))).toBeCloseTo(6.3, 2);
    core.set("a", "loop", 0);
    run(1);
    expect(sidePos(clocks.a, travel.see(core.position))).toBeCloseTo(7.3, 2);
    expect(sidePos(clocks.b, travel.see(core.position))).toBeCloseTo(core.position, 6);
    core.set("master", "jump", 2);
    run(0.5);
    expect(sidePos(clocks.a, travel.see(core.position))).toBeCloseTo(2.5, 2);
  });
});

describe("the section map", () => {
  it("cuts on the song's changes and evenly where it has none", () => {
    const energy = Array.from({ length: 48 }, (_, i) => (i < 16 ? 0.2 : i < 32 ? 0.9 : 0.5));
    const map = sectionsOf({ turns: [{ bar: 16.2, amount: 0.8 }, { bar: 32, amount: 0.6 }], energy }, 48);
    expect(map.map((s) => [s.bar, s.bars, s.name])).toEqual([[0, 16, "Quiet"], [16, 16, "Full"], [32, 16, "Middle"]]);
    expect(sectionsOf({ turns: [], energy: [] }, 32).map((s) => s.bar)).toEqual([0, 8, 16, 24]);
    expect(sectionsOf({ turns: [], energy: [] }, 6).map((s) => s.bar)).toEqual([0]);
  });
});
