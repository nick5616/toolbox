/** Streamed pieces give the same samples as whole buffers, and arrive through the store. */
import { describe, expect, it } from "vitest";
import { BoardCore } from "./core";
import { clip, insert, lane, pcm, plan } from "./fixtures";
import { level } from "./level";
import { planWants } from "./plan";
import { renderToArrays } from "./render";
import { Shelf } from "./shelf";
import { Store, type Wanted } from "./store";
import type { PcmBuffer, SoundPlan } from "./types";

const SR = 48000;
const HOP = 4096;
const MARGIN = 512;

/** A whole buffer cut into pieces, with a small hop so tests cross many edges. */
function pieces(b: PcmBuffer, hop = HOP): PcmBuffer {
  const nch = b.channels.length;
  const list: Int16Array[] = [];
  for (let k = 0; k * hop < b.frames; k++) {
    const from = Math.max(0, k * hop - MARGIN);
    const to = Math.min(b.frames, (k + 1) * hop + MARGIN);
    const d = new Int16Array((to - from) * nch);
    for (let i = from; i < to; i++) for (let c = 0; c < nch; c++) d[(i - from) * nch + c] = b.channels[c]![i]!;
    list[k] = d;
  }
  return { id: b.id, sampleRate: b.sampleRate, frames: b.frames, channels: [], pieces: list, hop, nch };
}

const noise = (id: string, sec: number, channels = 2) => pcm(id, sec, SR, (_t, i, c) => (((i * 7919 + c * 331) % 20011) / 20011 - 0.5) * 0.6, channels);

function diff(a: [Float32Array, Float32Array], b: [Float32Array, Float32Array]): number {
  expect(a[0].length).toBe(b[0].length);
  let n = 0;
  for (let ch = 0; ch < 2; ch++) for (let i = 0; i < a[ch]!.length; i++) if (a[ch]![i] !== b[ch]![i]) n++;
  return n;
}

async function same(p: SoundPlan, bufs: PcmBuffer[]) {
  const whole = await renderToArrays(p, new Map(bufs.map((b) => [b.id, b])));
  const cut = await renderToArrays(p, new Map(bufs.map((b) => [b.id, pieces(b)])));
  expect(diff(whole.mix!, cut.mix!)).toBe(0);
  expect(whole.mix![0].some((v) => v !== 0)).toBe(true);
}

describe("streamed pieces", () => {
  const a = noise("a", 3);
  const m = noise("m", 3, 1);

  it("plain, offset and mono", async () => {
    await same(plan([lane("x", [clip("a", 2, { inSec: 0.123 })]), lane("y", [clip("m", 2, { atSec: 0.3 })])], 2.5), [a, m]);
  });
  it("loops, seams, reverse and varispeed", async () => {
    await same(
      plan(
        [
          lane("x", [clip("a", 3, { loopSec: 0.31, inSec: 0.4 })]),
          lane("y", [clip("m", 2, { reverse: true, rate: 1.37, inSec: 0.05 })]),
          lane("z", [clip("a", 3, { id: "r", reverse: true, loopSec: 0.2, inSec: 1, rate: 0.71, fadeIn: 0.1, fadeOut: 0.2 })]),
          lane("fast", [clip("a", 0.7, { id: "f", rate: 3.9 })]),
        ],
        3,
      ),
      [a, m],
    );
  });
  it("swing, jumps, loops, tempo and a scratch", async () => {
    const events = [
      { sec: 0.4, target: "master", control: "jump", value: 1.9, glide: 0 },
      { sec: 0.7, target: "master", control: "loop", value: 0.25, glide: 0 },
      { sec: 1.2, target: "master", control: "loop", value: 0, glide: 0 },
      { sec: 1.4, target: "master", control: "tempo", value: 1.7, glide: 0.1 },
      { sec: 1.8, target: "a", control: "tempo", value: 0, glide: 0.05 },
      { sec: 2.0, target: "a", control: "tempo", value: 1, glide: 0.05 },
      { sec: 2.1, target: "a", control: "jump", value: 0.2, glide: 0 },
    ];
    await same(plan([lane("x", [clip("a", 3)], { side: "a", swing: 0.04, swingSlice: 0.25 }), lane("y", [clip("m", 3)], { side: "c" })], 3, { events }), [a, m]);
  });

  it("is silent with a fade where a piece is missing, and hears it when it lands", () => {
    const whole = noise("a", 1);
    const holey = pieces(whole);
    const kept = holey.pieces![3]!;
    delete holey.pieces![3];
    const core = new BoardCore(SR);
    core.setPlan(plan([lane("x", [clip("a", 1)])], 1), new Map([["a", holey]]));
    core.startRender();
    const L = new Float32Array(3 * HOP + 1024);
    core.process(L, new Float32Array(L.length), L.length);
    const at = (i: number) => Math.abs(L[i]!);
    const peak = (from: number, to: number) => Math.max(...Array.from({ length: to - from }, (_, i) => at(from + i)));
    expect(peak(3 * HOP - 200, 3 * HOP)).toBeGreaterThan(0.1);
    expect(peak(3 * HOP + 300, 3 * HOP + 1000)).toBe(0); // faded out inside the margin
    expect(core.missing).toBe(1);
    let missed = -1;
    core.takeMisses((_b, k) => (missed = k));
    expect(missed).toBe(3);
    holey.pieces![3] = kept;
    const more = new Float32Array(2048);
    core.process(more, new Float32Array(2048), 2048);
    expect(Math.max(...more.slice(400).map(Math.abs))).toBeGreaterThan(0.1);
    expect(Math.abs(more[0]!)).toBeLessThan(0.01);
  });
});

describe("decks and chains", () => {
  const a = noise("a", 1);
  const run = (p: SoundPlan) => renderToArrays(p, new Map([["a", a]]));

  it("any number of decks, each with a transport and a chain", async () => {
    const lanes = ["a", "b", "c", "d"].map((side, i) => lane(`l${i}`, [clip("a", 1, { id: `c${i}` })], { side }));
    const events = [{ sec: 0.5, target: "d", control: "mute", value: 1, glide: 0.005 }];
    const plain = await run(plan(lanes, 1, { events }));
    const filtered = await run(plan(lanes, 1, { events, sides: [{ id: "c", inserts: [insert("f", "filter", {})] }] }));
    expect(plain.mix![0].some((v) => v !== 0)).toBe(true);
    expect(diff(plain.mix!, filtered.mix!)).toBeGreaterThan(0);
  });

  it("adds, reorders, bypasses and removes inserts while playing without a step", () => {
    const tone = pcm("a", 4, SR, (t) => 0.4 * Math.sin(2 * Math.PI * 100 * t));
    const core = new BoardCore(SR);
    const chain = (ids: string[], off = false) =>
      plan([lane("x", [clip("a", 4)], { inserts: ids.map((id) => insert(id, id === "e" ? "eq3" : "filter", {}, { off })) })], 4);
    const bufs = new Map([["a", tone]]);
    core.setPlan(chain([]), bufs);
    core.play(0);
    const out: number[] = [];
    const L = new Float32Array(2400);
    const R = new Float32Array(2400);
    for (const p of [chain([]), chain(["e"]), chain(["e", "f"]), chain(["f", "e"]), chain(["f", "e"], true), chain(["f"]), chain([])]) {
      core.setPlan(p, bufs);
      for (let i = 0; i < 4; i++) {
        core.process(L, R, L.length);
        out.push(...L);
      }
    }
    let step = 0;
    for (let i = 500; i < out.length; i++) step = Math.max(step, Math.abs(out[i]! - out[i - 1]!));
    expect(step).toBeLessThan(0.02); // the sine itself moves 0.0053 a sample
    expect(core.meterList()).toHaveLength(0);
  });
});

describe("level", () => {
  it("is envelope × gain × side × crossfader", () => {
    const p = plan([lane("x", [clip("a", 2, { env: [{ sec: 0, v: 0.5 }] })], { gainDb: -6, side: "a" }), lane("y", [clip("a", 1)], {})], 2, {
      events: [{ sec: 1.5, target: "master", control: "xfade", value: 1, glide: 0 }],
    });
    expect(level(p, 0.5).get("x")).toBeCloseTo(0.25, 2);
    expect(level(p, 1.7).get("x")).toBe(0);
    expect(level(p, 1.7).get("y")).toBe(0);
  });
});

describe("the store", () => {
  const file = (frames: number) => {
    const data = new Int16Array(frames * 2).map((_, i) => i % 1000);
    return new Uint8Array(data.buffer);
  };
  const make = (budget: number) => {
    const shelf = new Shelf();
    const bad: string[] = [];
    const bytes = file(48000 * 40);
    const store = new Store({
      ready: (f) => (f === "bad" ? Promise.reject(new Error("no")) : Promise.resolve({ path: f, frames: 48000 * 40, channels: 2 })),
      urlFor: (p) => Promise.resolve(p),
      send: (m) => void shelf.take(m),
      bad: (n) => bad.push(n),
      budget,
      fetch: ((_u: string, init: RequestInit) => {
        const [from, to] = /(\d+)-(\d+)/.exec((init.headers as Record<string, string>).Range!)!.slice(1).map(Number);
        return Promise.resolve(new Response(bytes.slice(from, to! + 1), { status: 206 }));
      }) as typeof fetch,
    });
    return { store, shelf, bad };
  };

  it("fetches what is wanted, keeps to its budget and never drops what is playing", async () => {
    const { store, shelf, bad } = make(5 << 20);
    await store.want("x", [["s", 0, 0], ["s", 1, 5], ["bad", 0, 1]], 10);
    expect(bad).toEqual(["bad"]);
    expect(shelf.buffer("s").pieces![1]).toBeDefined();
    expect(shelf.buffer("s").pieces![0]![2048]).toBe(2048 % 1000);
    await store.want("x", [["s", 0, 0], ["s", 2, 1]], 2);
    expect(shelf.buffer("s").pieces![0]).toBeDefined();
    expect(shelf.buffer("s").pieces![1]).toBeUndefined();
    expect(shelf.buffer("s").pieces![2]).toBeDefined();
    expect(store.bytes).toBeLessThanOrEqual(5 << 20);
    store.close();
  });

  it("knows what a plan reads near a place", () => {
    const wants: Wanted[] = planWants(plan([lane("x", [clip("a", 100)])], 100), 40, 1);
    expect(wants.map((w) => w[1])).toEqual([3]);
  });
});
