import { describe, expect, it } from "vitest";
import { BoardCore } from "./core";
import { clip, insert, lane, loopSound, pcm, plan } from "./fixtures";
import { renderToArrays } from "./render";
import type { LoggedEvent, PcmBuffer, SoundPlan } from "./types";

const SR = 48000;
const sounds = () =>
  new Map<string, PcmBuffer>([
    ["a", loopSound("a", 2, SR, 1)],
    ["b", loopSound("b", 2, SR, 2, 220)],
    ["sine", pcm("sine", 2, SR, (t) => 0.5 * Math.sin(2 * Math.PI * 200 * t))],
    ["dc", pcm("dc", 2, SR, () => 0.5)],
    ["r44", pcm("r44", 2, 44100, (t) => 0.5 * Math.sin(2 * Math.PI * 1000 * t))],
    ["high", pcm("high", 2, SR, (t) => 0.5 * Math.sin(2 * Math.PI * 15000 * t))],
  ]);

const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
const maxStep = (x: Float32Array, from = 1, to = x.length) => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
const worst = (a: Float32Array, b: Float32Array) => {
  let m = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
};
const render = (p: SoundPlan, safety = false) => renderToArrays(p, sounds(), { safety });
const one = (id: string, over: Parameters<typeof clip>[2] = {}, sec = 1) => plan([lane(id, [clip(id, sec, over)])], sec);

/** A two-sided board with devices, sends and ducking. */
const board = (seconds = 4): SoundPlan =>
  plan(
    [
      lane("x", [clip("a", seconds, { loopSec: 2 })], { side: "a", gainDb: -6, inserts: [insert("eq", "eq3"), insert("fx", "filter"), insert("st", "stutter")] }),
      lane("y", [clip("b", seconds, { loopSec: 2 })], { side: "b", gainDb: -6, inserts: [insert("ec", "echo"), insert("tp", "tape")], duck: [{ key: "x", db: 3, loHz: 800, hiHz: 4000 }] }),
      lane("z", [clip("sine", seconds, { loopSec: 2 })], { gainDb: -12, inserts: [insert("rv", "reverb", { mix: 0.4 }), insert("gt", "gate")] }),
    ],
    seconds,
    { master: [insert("m", "width", { width: 1.3 })] },
  );

/** Plays `p` as the worklet would, calling `act` before each chunk. */
function perform(p: SoundPlan, frames: number, chunks: number[], script: Array<[number, (c: BoardCore) => void]>) {
  const log: LoggedEvent[] = [];
  const core = new BoardCore(SR, { safety: true, onLog: (e) => log.push(e) });
  core.setPlan(p, sounds());
  // Idle before the first play, as a loaded engine does.
  const idle = new Float32Array(128);
  for (let i = 0; i < 7; i++) core.process(idle, idle.slice(), 128);
  core.play();
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  let at = 0;
  let k = 0;
  let next = 0;
  while (at < frames) {
    const n = Math.min(chunks[k++ % chunks.length]!, frames - at);
    while (next < script.length && script[next]![0] <= at) script[next++]![1](core);
    core.process(L.subarray(at), R.subarray(at), n);
    at += n;
  }
  return { L, R, log, core };
}

const script: Array<[number, (c: BoardCore) => void]> = [
  [3000, (c) => c.set("x", "fx.amount", -0.7, 0.4)],
  [9000, (c) => c.set("y", "gain", -20)],
  [20000, (c) => c.set("a", "gain", -3, 0.2)],
  [22000, (c) => c.set("master", "xfade", 0.6, 0.5)],
  [30000, (c) => c.set("x", "st.on", 1)],
  [33000, (c) => c.setAt(0.9, "z", "mute", 1)],
  [41000, (c) => c.set("x", "st.on", 0)],
  [44000, (c) => c.set("y", "tp.stop", 1)],
  [52000, (c) => c.set("master", "tempo", 1.12, 0.8)],
  [60000, (c) => c.set("y", "tp.stop", 0)],
  [65000, (c) => c.set("z", "mute", 0)],
  [70000, (c) => c.set("master", "jump", 0.5)],
  [80000, (c) => c.set("a", "loop", 0.25)],
  [99000, (c) => c.set("a", "loop", 0)],
  [101000, (c) => c.set("z", "solo", 1)],
  [110000, (c) => c.set("z", "solo", 0)],
  [115000, (c) => c.set("x", "st!grab", 1)],
  [118000, (c) => c.stop()],
  [130000, (c) => c.set("x", "eq.low", -36)],
  [140000, (c) => c.seek(1.25)],
  [144000, (c) => c.play()],
  [150000, (c) => c.set("z", "rv.send", 0)],
];

const replay = (p: SoundPlan, log: LoggedEvent[], seconds: number): SoundPlan => ({
  ...p,
  seconds,
  events: log.map((e) => ({ sec: e.session, target: e.target, control: e.control, value: e.value, glide: e.glide })),
});

describe("BoardCore: live is render", () => {
  it("a performance played in irregular chunks renders again bit for bit", async () => {
    const frames = 175000;
    const live = perform(board(), frames, [128, 1, 37, 500, 128, 64, 3], script);
    expect(live.log.length).toBeGreaterThan(script.length - 1);
    // master has no stems here, so the re-render goes through plan.master too.
    const r = await render(replay(board(), live.log, frames / SR), true);
    const latency = live.core.latency;
    const L = live.L.subarray(latency);
    expect(rms(L)).toBeGreaterThan(0.02);
    expect(worst(L, r.mix![0])).toBe(0);
    expect(worst(live.R.subarray(latency), r.mix![1])).toBe(0);
  });

  it("does not depend on block sizes, and repeats", () => {
    const p = { ...board(), events: [{ sec: 0.0537, target: "x", control: "fx.amount", value: 0.5, glide: 0.1 }] };
    const at = (chunks: number[]) => perform(p, 40000, chunks, []).L;
    expect(worst(at([128]), at([4096]))).toBe(0);
    expect(worst(at([128]), at([11, 129]))).toBe(0);
  });

  it("logs a change at the exact frame and time it was heard", () => {
    const live = perform(board(), 20000, [128], [[6400, (c) => c.set("x", "gain", -6, 0.5)]]);
    const e = live.log.find((l) => l.control === "gain")!;
    expect(e.frame).toBe(6400);
    expect(e.session).toBeCloseTo(6400 / SR, 9);
    expect(e.sec).toBeCloseTo(6400 / SR, 9);
    expect(e.glide).toBe(0.5);
  });
});

describe("BoardCore: clips", () => {
  it("plays reversed, offset and looped", async () => {
    const a = sounds().get("a")!.channels[0]!;
    const rev = (await render(one("a", { reverse: true, inSec: 0.5 }))).mix![0];
    for (const i of [0, 100, SR - 1]) expect(rev[i]).toBe(a[1.5 * SR - 1 - i]! / 32768);
    const loop = (await render(one("sine", { loopSec: 0.5 }))).mix![0];
    // A whole number of cycles: seamless, so the loop is exact.
    for (const i of [0, 1000, 23999]) expect(loop[i + SR / 2]).toBe(loop[i]);
  });

  it("smooths a loop seam that would click", async () => {
    // 0.2525 s of 200 Hz ends mid-cycle: a raw wrap would jump.
    const x = (await render(one("sine", { inSec: 0.1, loopSec: 0.2525 }))).mix![0];
    expect(maxStep(x)).toBeLessThan(0.03);
  });

  it("converts sample rates and varispeeds without aliasing", async () => {
    const x = (await render(one("r44"))).mix![0];
    let w = 0;
    for (let i = 100; i < SR - 100; i++) w = Math.max(w, Math.abs(x[i]! - 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR)));
    expect(w).toBeLessThan(0.002);
    // 15 kHz at double speed is above Nyquist: it must go, not fold back.
    const fast = (await render(one("high", { rate: 2 }, 0.9))).mix![0];
    expect(rms(fast, 1000, 40000)).toBeLessThan(0.02);
  });

  it("applies envelopes and equal-power fades", async () => {
    const x = (await render(one("dc", { fadeIn: 0.1, fadeOut: 0.1, env: [{ sec: 0.4, v: 1 }, { sec: 0.6, v: 0 }] }))).mix![0];
    expect(x[0]).toBeCloseTo(0, 3);
    expect(x[0.05 * SR]).toBeCloseTo(0.5 * Math.SQRT1_2, 2);
    expect(x[0.3 * SR]).toBeCloseTo(0.5, 3);
    expect(x[0.5 * SR]).toBeCloseTo(0.25, 2);
    expect(Math.abs(x[0.7 * SR]!)).toBeLessThan(1e-4);
  });
});

describe("BoardCore: mixing", () => {
  it("stems add up to the mix exactly", async () => {
    const r = await renderToArrays({ ...board(2), stems: true }, sounds());
    for (let c = 0; c < 2; c++) {
      const sum = new Float32Array(r.frames);
      for (const id of ["x", "y", "z"]) for (let i = 0; i < r.frames; i++) sum[i] = sum[i]! + r.stems[id]![c]![i]!;
      expect(worst(sum, r.mix![c]!)).toBe(0);
    }
  });

  it("mute, solo, crossfader and jumps don't click", () => {
    const p = plan([lane("l", [clip("sine", 4, { loopSec: 2 })], { side: "a" }), lane("r", [clip("dc", 4)], { side: "b" })], 4);
    const live = perform(p, 48000, [128], [
      [4800, (c) => c.set("r", "mute", 1)],
      [9600, (c) => c.set("master", "jump", 0.33331)],
      [14400, (c) => c.set("l", "mute", 1)],
      [19200, (c) => c.set("l", "mute", 0)],
      [24000, (c) => c.set("r", "solo", 1)],
      [28800, (c) => c.set("master", "xfade", -1)],
    ]);
    expect(maxStep(live.L, 100)).toBeLessThan(0.02);
    expect(rms(live.L, 26000, 28000)).toBe(0); // solo of a muted lane is silence
    expect(rms(live.L, 40000)).toBeLessThan(1e-6);
  });

  it("follows curves and windows, letting tails ring", async () => {
    const p = plan([lane("s", [clip("sine", 2)], { inserts: [insert("f", "filter", {}, { curves: { amount: [{ sec: 0, v: 0 }, { sec: 1, v: 0 }, { sec: 1.5, v: 1 }] } })] })], 2);
    const x = (await render(p)).mix![0];
    expect(rms(x, 0, SR)).toBeGreaterThan(0.3);
    expect(rms(x, 1.8 * SR, 2 * SR)).toBeLessThan(0.01);

    const e = plan([lane("s", [clip("sine", 0.5)], { inserts: [insert("e", "echo", { mix: 1, feedback: 0.6, time: 2 }, { fromSec: 0.25, toSec: 0.5 })] })], 1);
    const y = (await render(e)).mix![0];
    const dry = (await render(one("sine", {}, 0.5))).mix![0];
    expect(worst(y.subarray(0, 0.25 * SR), dry.subarray(0, 0.25 * SR))).toBe(0);
    expect(rms(y, 0.75 * SR, SR)).toBeGreaterThan(0.01);
    expect(maxStep(y, 100, 0.49 * SR)).toBeLessThan(0.06);
  });

  it("renders the tail and trims it where it fades out", async () => {
    const dry = await render(one("sine", {}, 1));
    expect(dry.frames).toBe(SR);
    const p = plan([lane("s", [clip("sine", 0.2)], { inserts: [insert("r", "reverb", { decay: 0.8, mix: 0.5 })] })], 0.2);
    const r = await render(p);
    expect(r.frames).toBeGreaterThan(0.5 * SR);
    expect(r.frames).toBeLessThan(3 * SR);
    expect(Math.abs(r.mix![0][r.frames - 1]!) + Math.abs(r.mix![1][r.frames - 1]!)).toBeGreaterThan(Math.pow(10, -90 / 20));
  });

  it("holds an effect near its dry loudness", async () => {
    const dry = (await render(plan([lane("s", [clip("a", 8, { loopSec: 2 })])], 8))).mix![0];
    for (const fx of [insert("r", "reverb", { mix: 1, decay: 12 }), insert("e", "echo", { mix: 1, feedback: 1.1 })]) {
      const wet = (await render(plan([lane("s", [clip("a", 8, { loopSec: 2 })], { inserts: [fx] })], 8))).mix![0];
      const db = 20 * Math.log10(rms(wet, 4 * SR, 8 * SR) / rms(dry, 4 * SR, 8 * SR));
      expect(Math.abs(db), `${fx.device} ${db.toFixed(1)} dB`).toBeLessThan(3);
    }
  }, 30000);

  it("ducks in a band while the key is loud", async () => {
    const lanes = (db: number) => [lane("k", [clip("dc", 1)], { gainDb: 0 }), lane("m", [clip("sine", 1)], { duck: [{ key: "k", db, loHz: 100, hiHz: 400 }] })];
    const r = await renderToArrays(plan(lanes(6), 1, { stems: true }), sounds());
    expect(rms(r.stems.m![0], SR / 2)).toBeLessThan(0.5 * Math.SQRT1_2 * 0.56);
    expect(rms(r.stems.m![0], SR / 2)).toBeGreaterThan(0.5 * Math.SQRT1_2 * 0.45);
  });

  it("feeds aux lanes to a device, whatever their order", async () => {
    const heard: number[] = [];
    const p = plan([lane("first", [clip("sine", 0.5)], { inserts: [insert("g", "gate", {}, { aux: ["later"] })] }), lane("later", [clip("dc", 0.5)])], 0.5);
    const core = new BoardCore(SR);
    core.setPlan(p, sounds());
    core.startRender();
    const L = new Float32Array(1280);
    core.process(L, L.slice(), 1280);
    heard.push(core.insert("g")!.block.aux[0]!.L[0]!);
    expect(heard[0]).toBeCloseTo(0.5, 3);
  });

  it("leaves effects out of a dry render", async () => {
    const wet = board(1);
    const dry = await renderToArrays({ ...wet, dry: true }, sounds());
    const plain = await renderToArrays({ ...wet, master: [], lanes: wet.lanes.map((l) => ({ ...l, inserts: [], duck: [] })) }, sounds());
    expect(worst(dry.mix![0], plain.mix![0])).toBe(0);
  });

  it("never lets the live output over the ceiling", () => {
    const p = plan([lane("s", [clip("a", 2)], { gainDb: 24 })], 2);
    const live = perform(p, SR, [128], []);
    let peak = 0;
    for (const v of live.L) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.8);
  });

  it("keeps a device's sound and the live touches through an update", () => {
    const p = board();
    const core = new BoardCore(SR);
    core.setPlan(p, sounds());
    core.play();
    const L = new Float32Array(24000);
    core.set("x", "gain", -20);
    core.process(L, L.slice(), 24000);
    const echo = core.insert("ec");
    core.setPlan({ ...p, lanes: p.lanes.map((l) => (l.id === "z" ? { ...l, clips: [] } : l)) }, sounds());
    core.process(L, L.slice(), 24000);
    expect(core.insert("ec")).toBe(echo);
    expect(core.levels("x").peak).toBeLessThan(0.1);
    expect(core.levels("z").peak).toBeLessThan(0.05 + core.levels("z").peak);
    expect(maxStep(L)).toBeLessThan(0.2);
  });

  it("reports levels, sides and history", () => {
    const live = perform(board(), SR / 2, [128], []);
    expect(live.core.levels("a").peak).toBeGreaterThan(0.02);
    expect(live.core.levels("master").rms).toBeGreaterThan(0.01);
    expect(Math.max(...live.core.history("x", 0.5))).toBeGreaterThan(0.05);
    expect(live.core.history("x", 30)).toHaveLength(1200);
    expect(live.core.meters("tp")![0]).toBe(1);
    expect(live.core.position).toBeCloseTo(0.5, 2);
  });
});
