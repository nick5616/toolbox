/**
 * The LanePlayer in a real browser, through the real AudioWorklet: the plan is
 * changed every way while playing and the captured samples are searched for
 * clicks and gaps. A click is a spike in the second difference; the sounds are
 * smooth, so the steady plans give the floor.
 */
import { createLiveEngine, type Engine } from "../../live-audio";
import { clip, insert, lane, plan } from "../../live-audio/fixtures";
import type { SoundLane, SoundPlan } from "../../live-audio/types";
import { LanePlayer } from "../player";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const urlFor = (p: string) => Promise.resolve(`/kit-120/${p}.wav`);

const loop = (name: string, over: Partial<SoundLane> = {}, clipOver = {}): SoundLane =>
  lane(`music/${name}`, [clip(name, 120, { loopSec: 8, ...clipOver })], over);
const make = (lanes: SoundLane[], over: Partial<SoundPlan> = {}) => plan(lanes, 120, { sampleRate: 48000, ...over });

interface Take {
  engine: Engine;
  player: LanePlayer;
  chunks: Float32Array[];
  stop: () => void;
}

async function take(first: SoundPlan): Promise<Take> {
  let engine!: Engine;
  const player = new LanePlayer({ urlFor, createEngine: async () => (engine = await createLiveEngine()) });
  player.setPlan(first);
  await player.play(0);
  const chunks: Float32Array[] = [];
  const stop = engine.capture({ data: (f) => chunks.push(f), end: () => {} });
  return { engine, player, chunks, stop };
}

function left(chunks: Float32Array[]): Float32Array {
  const n = chunks.reduce((s, c) => s + c.length / 2, 0);
  const out = new Float32Array(n);
  let at = 0;
  for (const c of chunks) for (let i = 0; i < c.length; i += 2) out[at++] = c[i]!;
  return out;
}

/** The sharpest corner, the biggest step and the quietest 20 ms. */
function measure(x: Float32Array, from = 2000, to = x.length) {
  let corner = 0;
  let cornerAt = 0;
  let step = 0;
  let quiet = Infinity;
  for (let i = from + 2; i < to; i++) {
    const d2 = Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!);
    if (d2 > corner) {
      corner = d2;
      cornerAt = i;
    }
    step = Math.max(step, Math.abs(x[i]! - x[i - 1]!));
  }
  for (let i = from; i + 960 <= to; i += 960) {
    let s = 0;
    for (let k = i; k < i + 960; k++) s += x[k]! * x[k]!;
    quiet = Math.min(quiet, Math.sqrt(s / 960));
  }
  return { corner: +corner.toFixed(5), cornerAt, step: +step.toFixed(5), quietestRms: +quiet.toFixed(5), seconds: +((to - from) / 48000).toFixed(2) };
}

/**
 * The strict run: every lane reads the pad, the smoothest of the sounds, so a
 * step the size of a hundredth of full scale would stand out.
 */
async function strict() {
  const pad = (id: string, inSec: number, over: Partial<SoundLane> = {}, clipOver = {}) =>
    lane(`pad/${id}`, [clip("pad", 120, { loopSec: 8, inSec, ...clipOver })], over);
  const versions: SoundPlan[] = [
    make([pad("a", 0), pad("b", 2)]),
    make([pad("a", 0), pad("b", 2), pad("c", 4)]),
    make([pad("a", 0), pad("c", 4)]),
    make([pad("a", 1.37, { gainDb: -9 }), pad("c", 4)]),
    make([pad("a", 1.37, { inserts: [insert("f", "filter", { amount: -0.5 })] }), pad("c", 4)]),
    make([pad("a", 1.37, { inserts: [insert("w", "width", { width: 1.6 })] }), pad("d", 6)]),
    make([pad("a", 0), pad("d", 6, {}, { env: [{ sec: 0, v: 0.3 }] })]),
  ];
  let floor = 0;
  for (const v of versions) {
    const t = await take(v);
    await sleep(1200);
    floor = Math.max(floor, measure(left(t.chunks), 4800).corner);
    t.player.release();
  }
  const t = await take(versions[0]!);
  await sleep(500);
  for (const v of versions.slice(1)) {
    t.player.setPlan(v);
    await sleep(400);
  }
  for (let i = 0; i < 60; i++) {
    t.player.setPlan(make([pad("a", (i % 8) * 0.01, {}, { env: [{ sec: 0, v: 0.4 + (i % 30) / 60 }] }), pad("b", 2)]));
    await sleep(16);
  }
  await sleep(300);
  for (const on of [true, false]) {
    t.player.setMute("pad/b", on);
    await sleep(250);
    t.player.setSolo("pad/a", on);
    await sleep(250);
  }
  for (let i = 0; i < 6; i++) {
    t.player.pause();
    await t.player.play();
    await sleep(120);
  }
  t.player.loop({ from: 0.5, to: 1 });
  await sleep(2400);
  t.stop();
  await sleep(200);
  const changed = measure(left(t.chunks), 4800);
  t.player.release();

  // Proof that the measure hears a change made without care.
  const raw = await take(versions[0]!);
  await sleep(700);
  await raw.engine.update(make([pad("a", 3.1)]));
  await sleep(500);
  raw.stop();
  await sleep(200);
  const careless = measure(left(raw.chunks), 4800);
  raw.player.release();
  return { floorCorner: floor, changedCorner: changed.corner, seconds: changed.seconds, ratio: +(changed.corner / floor).toFixed(2), carelessCorner: careless.corner };
}

async function harness() {
  const base = () => [loop("pad", { gainDb: -6 }), loop("chords", { gainDb: -6 })];
  const versions: SoundPlan[] = [
    make(base()),
    make([...base(), loop("bass", { gainDb: -8 })]), // a lane arrives
    make([loop("pad", { gainDb: -6 }), loop("bass", { gainDb: -8 })]), // one leaves
    make([loop("pad", { gainDb: -12 }, { inSec: 1.37 }), loop("bass", { gainDb: -8 })]), // fader and a block moved
    make([loop("pad", { gainDb: -12, inserts: [insert("f", "filter", { amount: -0.6 })] }), loop("bass", { gainDb: -8 })]), // a device arrives
    make([loop("pad", { gainDb: -12, inserts: [insert("w", "width", { width: 1.6 })] }), loop("voice", { gainDb: -8 })]), // one device for another
    make([loop("pad"), loop("voice", { gainDb: -8 }, { env: [{ sec: 0, v: 0.3 }] })]),
  ];

  // The floor: each version played steadily.
  let floorCorner = 0;
  let floorStep = 0;
  for (const v of versions) {
    const t = await take(v);
    await sleep(2500);
    const m = measure(left(t.chunks), 4800);
    floorCorner = Math.max(floorCorner, m.corner);
    floorStep = Math.max(floorStep, m.step);
    t.player.release();
  }

  // Every change, while playing.
  const t = await take(versions[0]!);
  const heads: number[] = [];
  t.player.subscribePlayhead((b) => heads.push(b));
  await sleep(700);
  for (const v of versions.slice(1)) {
    t.player.setPlan(v);
    await sleep(600);
  }
  // A drag: a new plan every 16 ms.
  for (let i = 0; i < 90; i++) {
    t.player.setPlan(make([loop("pad", {}, { env: [{ sec: 0, v: 0.4 + (i % 30) / 60 }] }), loop("chords", { gainDb: -8 }, { inSec: (i % 8) * 0.01 })]));
    await sleep(16);
  }
  await sleep(300);
  t.player.setMute("music/chords", true);
  await sleep(300);
  t.player.setMute("music/chords", false);
  await sleep(300);
  t.player.setSolo("music/pad", true);
  await sleep(300);
  t.player.setSolo("music/pad", false);
  t.player.setPlan(make(base(), { tempoBpm: 100 })); // the same bar at another time
  await sleep(600);
  t.player.loop({ from: 1, to: 1.5 });
  await sleep(2600);
  const barInLoop = t.player.bar();
  t.player.loop(null);
  await t.player.audition({ path: "voice", fromMs: 1000 });
  await sleep(1400);
  const level = t.player.level().rms;
  t.stop();
  await sleep(200);
  const changed = measure(left(t.chunks), 4800);
  const state = t.player.getState();
  t.player.release();

  // Hovering a print: eight seconds, cut short to two, then back.
  const main = make(base());
  const t2 = await take(main);
  await sleep(500);
  await t2.player.preview(make([loop("bass"), loop("voice")]), 4, 2);
  await sleep(1000);
  const during = t2.player.getState().previewing;
  await sleep(1800);
  const after = t2.player.getState();
  const hover = measure(left(t2.chunks), 4800);
  const each: Record<string, number> = {};
  for (const n of ["bass", "voice"]) {
    const tk = await take(make([loop(n)]));
    await sleep(3000);
    each[n] = measure(left(tk.chunks), 4800).corner;
    tk.player.release();
  }
  t2.player.release();

  return {
    strict: await strict(),
    floor: { corner: floorCorner, step: floorStep },
    changed,
    hover,
    each,
    ratio: +(changed.corner / floorCorner).toFixed(2),
    hoverRatio: +(hover.corner / Math.max(floorCorner, each.bass!, each.voice!)).toFixed(2),
    previewed: during && !after.previewing && after.playing,
    barInLoop: +barInLoop.toFixed(3),
    playheadReports: heads.length,
    level: +level.toFixed(4),
    error: state.error,
  };
}

(window as unknown as { harness: typeof harness }).harness = harness;
