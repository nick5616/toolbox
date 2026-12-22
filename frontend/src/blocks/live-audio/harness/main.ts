/**
 * In a real browser, through the real AudioWorklet: a performance is captured
 * and rendered again offline, and the delay from set() to the changed sound
 * leaving the engine is timed. Sounds are generated here.
 */
import { createLiveEngine, renderSound, type LoggedEvent, type SoundPlan } from "..";
import { clip, insert, lane, loopSound, plan } from "../fixtures";
import type { PcmBuffer } from "../types";

const SR = 48000;
const names = ["drums", "bass", "chords", "lead", "pad", "voice", "kick", "hat"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function wavUrl(b: PcmBuffer): string {
  const data = new Int16Array(b.frames * 2);
  for (let i = 0; i < b.frames; i++) {
    data[i * 2] = b.channels[0]![i]!;
    data[i * 2 + 1] = b.channels[1]![i]!;
  }
  const head = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  head.setUint32(4, 36 + data.byteLength, true);
  text(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 2, true);
  head.setUint32(24, b.sampleRate, true);
  head.setUint32(28, b.sampleRate * 4, true);
  head.setUint16(32, 4, true);
  head.setUint16(34, 16, true);
  text(36, "data");
  head.setUint32(40, data.byteLength, true);
  return URL.createObjectURL(new Blob([head.buffer as ArrayBuffer, data.buffer as ArrayBuffer], { type: "audio/wav" }));
}

const files = new Map<string, string>();
const urlFor = (p: string) => Promise.resolve(files.get(p)!);

function board(): SoundPlan {
  names.forEach((n, i) => files.set(n, wavUrl(loopSound(n, 8, SR, i + 1, 110 * (1 + i / 3)))));
  return plan(
    names.map((n, i) =>
      lane(n, [clip(n, 120, { loopSec: 8 })], {
        gainDb: -9,
        side: i < 4 ? "a" : "b",
        inserts: [insert(`eq${i}`, "eq3"), insert(`f${i}`, "filter"), ...(i < 2 ? [insert(`r${i}`, "reverb"), insert(`e${i}`, "echo")] : [])],
      }),
    ),
    120,
  );
}

async function compare() {
  const engine = await createLiveEngine();
  const errors: string[] = [];
  engine.onError((m) => errors.push(m));
  await engine.load(board(), urlFor);
  const log: LoggedEvent[] = [];
  engine.onLog((e) => log.push(e));
  const chunks: Float32Array[] = [];
  let ended = false;
  const end = engine.capture({ data: (f) => chunks.push(f), end: () => (ended = true) });
  await engine.play();
  const moves: Array<[string, string, number, number?]> = [
    ["drums", "f0.amount", -0.6, 0.5], ["bass", "gain", -20], ["a", "gain", -3, 0.2], ["master", "xfade", 0.5, 1], ["chords", "eq2.low", -36],
    ["lead", "mute", 1], ["master", "tempo", 1.08, 0.6], ["drums", "e0.send", 0], ["lead", "mute", 0], ["master", "jump", 2], ["master", "loop", 1], ["master", "loop", 0],
  ];
  for (const [i, m] of moves.entries()) {
    await sleep(250 + ((i * 7) % 5) * 90);
    engine.set(...m);
  }
  await sleep(600);
  const load = engine.state().load;
  const latency = engine.state().latency;
  end();
  while (!ended) await sleep(20);
  const rate = engine.context!.sampleRate;
  const out = engine.context!.outputLatency;
  await engine.dispose();

  const total = chunks.reduce((n, c) => n + c.length, 0) / 2;
  const again = board();
  again.seconds = total / rate;
  again.events = log.map((e) => ({ sec: e.session, target: e.target, control: e.control, value: e.value, glide: e.glide }));
  const t = performance.now();
  const r = await renderSound(again, urlFor, { safety: true });
  const renderMs = performance.now() - t;
  let worst = 0;
  let peak = 0;
  let at = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i += 2, at++) {
      if (at >= r.frames) break;
      worst = Math.max(worst, Math.abs(c[i]! - r.mix![0][at]!), Math.abs(c[i + 1]! - r.mix![1][at]!));
      peak = Math.max(peak, Math.abs(c[i]!));
    }
  }
  return {
    errors,
    events: log.length,
    capturedSec: total / rate,
    differenceDbfs: worst === 0 ? "identical" : 20 * Math.log10(worst),
    peak,
    workletLoad: load,
    reportedLatencyMs: latency * 1000,
    outputLatencyMs: out * 1000,
    renderMs,
    renderedSec: r.frames / rate,
  };
}

/** Records the engine's output by context frame, to find when a change arrives. */
const RECORDER = `registerProcessor("probe", class extends AudioWorkletProcessor {
  constructor() { super(); this.want = 0; this.port.onmessage = (e) => (this.want = e.data); }
  process(inputs) {
    const x = inputs[0][0];
    if (this.want && x) for (let i = 0; i < x.length; i++) {
      if ((this.want > 0) === (Math.abs(x[i]) > 0.25)) { this.port.postMessage(currentFrame + i); this.want = 0; break; }
    }
    return true;
  }
});`;

async function delay() {
  const ctx = new AudioContext({ sampleRate: SR, latencyHint: "interactive" });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([RECORDER], { type: "text/javascript" })));
  const probe = new AudioWorkletNode(ctx, "probe", { numberOfInputs: 1, numberOfOutputs: 1 });
  probe.connect(ctx.destination);
  const engine = await createLiveEngine({ context: ctx, destination: probe });
  files.set("dc", wavUrl({ id: "dc", sampleRate: SR, frames: SR, channels: [new Int16Array(SR).fill(16384), new Int16Array(SR).fill(16384)] }));
  await engine.load(plan([lane("dc", [clip("dc", 120, { loopSec: 1 })])], 120), urlFor);
  await engine.play();
  await sleep(300);
  const times: number[] = [];
  for (let k = 0; k < 40; k++) {
    await sleep(60 + (k % 7) * 3);
    const muted = k % 2 === 0;
    const heard = new Promise<number>((resolve) => (probe.port.onmessage = (e: MessageEvent<number>) => resolve(e.data)));
    probe.port.postMessage(muted ? -1 : 1);
    await sleep(20);
    const asked = ctx.currentTime;
    // A 1 ms glide: the threshold (half the level) is crossed about half a millisecond in.
    engine.set("dc", "mute", muted ? 1 : 0, 0.001);
    times.push(((await heard) / SR - asked) * 1000);
  }
  const outputLatencyMs = ctx.outputLatency * 1000;
  const baseLatencyMs = ctx.baseLatency * 1000;
  await engine.dispose();
  await ctx.close();
  times.sort((a, b) => a - b);
  return { medianMs: times[20], minMs: times[0], maxMs: times[39], baseLatencyMs, outputLatencyMs };
}

Object.assign(window, { harness: async () => ({ replay: await compare(), controlToEngineOutput: await delay() }) });
