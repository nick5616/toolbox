/** What Jam's Bend devices promise, checked through the one mixer. */
import { describe, expect, it } from "vitest";
import { BoardCore } from "../../live-audio/core";
import { clip, insert, lane, pcm, plan } from "../../live-audio/fixtures";
import { renderToArrays } from "../../live-audio/render";
import type { PcmBuffer, SoundPlan } from "../../live-audio/types";
import { mulberry32 } from "../lib/math";
import { MEMORY_GAIN } from "../memory/dsp";

const SR = 48000;
const noise = mulberry32(5);
/** 120 BPM: a beat is 0.5 s, a bar 2 s. Hits on every eighth, alternately hard and soft. */
const HITS = [1, 0.25, 0.6, 0.15];
const sounds = new Map<string, PcmBuffer>([
  ["noise", pcm("noise", 8, SR, () => 0.3 * (noise() * 2 - 1))],
  ["tone", pcm("tone", 8, SR, (t) => 0.3 * Math.sin(2 * Math.PI * 330 * t) + 0.1 * Math.sin(2 * Math.PI * 2500 * t))],
  ["hits", pcm("hits", 8, SR, (t) => HITS[Math.floor(t / 0.25) % 4]! * 0.6 * Math.exp(-(t % 0.25) * 40) * Math.sin(2 * Math.PI * 180 * t))],
]);

const render = async (p: SoundPlan) => (await renderToArrays(p, sounds, {})).mix![0];
const one = (buffer: string, seconds: number, over: Partial<SoundPlan> = {}, inserts = [] as ReturnType<typeof insert>[]) => plan([lane("x", [clip(buffer, seconds)], { inserts })], seconds, over);
const rms = (x: Float32Array, a = 0, b = x.length) => {
  const from = Math.round(a);
  const to = Math.round(b);
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
const step = (x: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
/** Energy near one frequency (Goertzel). */
const at = (x: Float32Array, hz: number, from: number, n: number) => {
  const c = 2 * Math.cos((2 * Math.PI * hz) / SR);
  let a = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const v = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) + c * a - b;
    b = a;
    a = v;
  }
  return Math.sqrt(Math.max(0, a * a + b * b - c * a * b)) / n;
};

describe("trade", () => {
  const two = (on: number) =>
    plan(
      [
        lane("a", [clip("noise", 4)], { inserts: [insert("a/trade", "trade", { side: 0, on, split: 0.55 })] }),
        lane("b", [clip("noise", 4)], { inserts: [insert("b/trade", "trade", { side: 1, on, split: 0.55 })] }),
      ],
      4,
    );

  it("adds back up to the original when both sides are the same", async () => {
    const traded = await render(two(1));
    const original = await render(one("noise", 4));
    for (const hz of [60, 200, 600, 1000, 1500, 3000, 8000, 14000]) {
      let t = 0;
      let o = 0;
      for (let from = SR; from + 8192 <= 4 * SR; from += 8192) {
        t += at(traded, hz, from, 8192) ** 2;
        o += at(original, hz, from, 8192) ** 2;
      }
      expect(Math.abs(10 * Math.log10(t / o))).toBeLessThan(0.4);
    }
    expect(Math.abs(20 * Math.log10(rms(traded, SR) / rms(original, SR)))).toBeLessThan(0.05);
  });

  it("is out of the way bit for bit when off", async () => {
    const off = await render(one("noise", 1, {}, [insert("x/trade", "trade", { on: 0 })]));
    expect(off).toEqual(await render(one("noise", 1)));
  });

  it("gives A the bottom and B the top", async () => {
    const solo = (side: number) => render(one("noise", 2, {}, [insert("x/trade", "trade", { side, on: 1, split: 0.5 })]));
    const low = await solo(0);
    const high = await solo(1);
    expect(at(low, 100, SR, 16384)).toBeGreaterThan(at(high, 100, SR, 16384) * 30);
    expect(at(high, 8000, SR, 16384)).toBeGreaterThan(at(low, 8000, SR, 16384) * 30);
  });

  it("is turned on every lane at once by */", () => {
    const core = new BoardCore(SR);
    core.setPlan(two(0), sounds);
    core.play();
    core.set("master", "*/trade.on", 1);
    core.process(new Float32Array(256), new Float32Array(256), 256);
    expect(core.insert("a/trade")!.value("on")).toBe(1);
    expect(core.insert("b/trade")!.value("on")).toBe(1);
  });
});

describe("tension", () => {
  const p = (seconds = 5) => plan([lane("x", [clip("tone", seconds)])], seconds, { master: [insert("master/tension", "tension", {}, { off: false })] });

  it("releases on the downbeat's own sample", async () => {
    const dry = await render(one("tone", 5));
    const core = new BoardCore(SR);
    core.setPlan(p(), sounds);
    core.play();
    const out = new Float32Array(4 * SR);
    const run = (from: number, to: number) => {
      for (let i = from; i < to; i += 128) core.process(out.subarray(i, i + 128), new Float32Array(128), Math.min(128, to - i));
    };
    run(0, SR);
    core.set("master", "master/tension.amount", 90);
    core.setAt(2, "master", "master/tension.amount", 0); // the ordinary 10 ms glide
    run(SR, 4 * SR);
    const down = 2 * SR;
    const diff = (i: number) => Math.abs(out[i]! - dry[i]!);
    expect(rms(out, 1.6 * SR, down)).not.toBeCloseTo(rms(dry, 1.6 * SR, down), 3);
    expect(diff(down - 50)).toBeGreaterThan(0.001);
    // 2 ms of fade, then exactly the sound that went in.
    for (let i = down + 128; i < down + SR; i++) expect(diff(i)).toBe(0);
    expect(step(out, down - 64, down + 256)).toBeLessThan(0.2);
  });

  it("rolls the hit it caught from the lanes it listens to", async () => {
    const roll = (aux: string[]) =>
      render(
        plan([lane("x", [clip("tone", 4)]), lane("d", [clip("hits", 4)], { gainDb: -60 })], 4, {
          master: [insert("master/tension", "tension", { amount: 90 }, { aux })],
        }),
      );
    const listening = await roll(["d"]);
    expect(listening.some((v, i) => Math.abs(v - 0) > 0.001 && i > 2 * SR)).toBe(true);
    expect(listening).toEqual(await roll(["d"]));
  });
});

describe("freeze", () => {
  const frozen = () => plan([lane("x", [clip("tone", 1.5)])], 6, { master: [insert("master/freeze", "freeze", { over: 1, level: 1 })], events: [{ sec: 1, target: "master", control: "master/freeze.hold", value: 1, glide: 0.001 }, { sec: 4, target: "master", control: "master/freeze.hold", value: 0, glide: 0.001 }] });

  it("holds the instant steady and without clicks after the music has gone", async () => {
    const out = await render(frozen());
    const windows: number[] = [];
    for (let t = 1.8; t < 3.9; t += 0.1) windows.push(rms(out, t * SR, (t + 0.1) * SR));
    const mean = windows.reduce((a, b) => a + b, 0) / windows.length;
    expect(mean).toBeGreaterThan(0.1);
    for (const w of windows) expect(Math.abs(20 * Math.log10(w / mean))).toBeLessThan(1.2);
    // No step bigger than the sound itself makes.
    expect(step(out, 0.9 * SR, 4.8 * SR)).toBeLessThan(0.12);
    expect(at(out, 330, 2 * SR, 16384)).toBeGreaterThan(at(out, 420, 2 * SR, 16384) * 50);
    expect(rms(out, 5 * SR, 5.5 * SR)).toBeLessThan(0.001);
    expect(await render(frozen())).toEqual(out);
  });

  it("plays the held sound at other notes", async () => {
    const p = frozen();
    p.events.push({ sec: 2, target: "master", control: "master/freeze.note", value: 12, glide: 0.001 });
    const out = await render(p);
    expect(at(out, 660, 2.6 * SR, 16384)).toBeGreaterThan(at(out, 330, 2.6 * SR, 16384) * 5);
  });
});

describe("density", () => {
  const board = (amount: number) => one("hits", 8, {}, [insert("x/density", "density", { amount })]);
  /** Loudness of each of the four kinds of hit, in a bar past the learning. */
  const kinds = (x: Float32Array) => [0, 1, 2, 3].map((k) => rms(x, Math.round((6 + k * 0.25 + 0.002) * SR), Math.round((6 + k * 0.25 + 0.05) * SR)));

  it("is bit-transparent at neutral", async () => expect(await render(board(0))).toEqual(await render(one("hits", 8))));

  it("leaves out the weakest hits first", async () => {
    const dry = kinds(await render(board(0)));
    const some = kinds(await render(board(-0.5)));
    // Strongest (0) and second (2) stay; the two soft ones go.
    expect(some[0]).toBeCloseTo(dry[0]!, 4);
    expect(some[2]).toBeCloseTo(dry[2]!, 4);
    expect(some[1]! / dry[1]!).toBeLessThan(0.05);
    expect(some[3]! / dry[3]!).toBeLessThan(0.05);
    const few = kinds(await render(board(-0.75)));
    expect(few[2]! / dry[2]!).toBeLessThan(0.05);
    expect(few[0]).toBeCloseTo(dry[0]!, 4);
  });

  it("strikes the strongest twice", async () => {
    const dry = await render(board(0));
    const more = await render(board(0.25));
    const half = (x: Float32Array, t: number) => rms(x, Math.round((t + 0.064) * SR), Math.round((t + 0.11) * SR));
    // The hard hit (t = 6) is struck again a thirty-second later; the soft one isn't.
    expect(half(more, 6)).toBeGreaterThan(half(dry, 6) * 4);
    expect(half(more, 6.75)).toBeCloseTo(half(dry, 6.75), 4);
  });
});

describe("groove steal", () => {
  const p = (amount: number, muteAt?: number) =>
    plan(
      [lane("d", [clip("hits", 8)]), lane("x", [clip("tone", 8)], { inserts: [insert("x/groove", "groove-steal", { amount, from: 0 }, { aux: ["d", "x"] })] })],
      8,
      { stems: true, events: muteAt === undefined ? [] : [{ sec: muteAt, target: "d", control: "mute", value: 1, glide: 0.01 }] },
    );
  const tone = async (plan_: SoundPlan) => (await renderToArrays(plan_, sounds, {})).stems.x![0];
  const openShut = (x: Float32Array, bar: number) => rms(x, Math.round((bar + 0.005) * SR), Math.round((bar + 0.04) * SR)) / (rms(x, Math.round((bar + 0.2) * SR), Math.round((bar + 0.245) * SR)) + 1e-9);

  it("opens and closes to the other lane, and remembers it when that stops", async () => {
    expect(openShut(await tone(p(0)), 2)).toBeCloseTo(1, 0);
    const taken = await tone(p(1, 4));
    expect(openShut(taken, 2)).toBeGreaterThan(8);
    expect(openShut(taken, 6)).toBeGreaterThan(8); // muted by now
  });
});

describe("memory", () => {
  it("brings back, to the sample, what was heard 8 bars ago", async () => {
    const seconds = 20; // 8 bars at 120 = 16 s
    const p = plan([lane("x", [clip("noise", seconds, { loopSec: 7 })])], seconds, { master: [insert("master/memory", "memory", { amount: 1 })] });
    const out = await render(p);
    const dry = await render(plan([lane("x", [clip("noise", seconds, { loopSec: 7 })])], seconds));
    const back = 16 * SR;
    for (let i = 0; i < back; i += 997) expect(out[i]).toBe(dry[i]);
    for (let i = back; i < back + SR; i += 101) expect(out[i]! - dry[i]!).toBeCloseTo(dry[i - back]! * MEMORY_GAIN, 5);
    expect(await render(p)).toEqual(out);
  }, 120_000);
});
