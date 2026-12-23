/**
 * Laser Box: every echo is a place the beam touches. The box is traced
 * (trace.ts) and each touch becomes a tap on a delay line, late by exactly the
 * distance travelled and panned to where it landed. Beams that went through
 * the prism read delay lines of their own band. When anything moves, the old
 * set of taps fades into the new one, so there is no zipper and no click:
 * taps never slide.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { Svf } from "../lib/filters";
import { Bands, rng } from "../geode/bands";
import { Leveller } from "../thing/level";
import { BOX_W, HIT, MAX_HITS, newTrace, secondsPerUnit, trace, type Box } from "./trace";

/** Longest echo. */
const SECONDS = 8;
const FADE_SEC = 0.04;
/** Meters: rms, low, mid, high, seconds per unit, echoes, three zap ages (s) and pitches. */
export const LASER_METERS = 12;
const BEAM_GAIN = [1, 1.25, 1.5, 1.4];
const ZAP_NOTES = [62, 65, 67, 69, 72, 74, 77, 81];

interface Taps {
  n: number;
  at: Int32Array;
  line: Uint8Array;
  l: Float32Array;
  r: Float32Array;
}
const taps = (): Taps => ({ n: 0, at: new Int32Array(MAX_HITS), line: new Uint8Array(MAX_HITS), l: new Float32Array(MAX_HITS), r: new Float32Array(MAX_HITS) });

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  let size = 16;
  while (size < sr * SECONDS + 8) size *= 2;
  const mask = size - 1;
  const lines = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const low = new Svf().set(sr, 420, 0.7);
  const mid = new Svf().set(sr, 1200, 0.8);
  const high = new Svf().set(sr, 2600, 0.7);
  const bands = new Bands(sr);
  const level = new Leveller(sr, 0.5);
  let now = taps();
  let next = taps();
  const tr = newTrace();
  const box: Box & { turn: number[] } = { aim: 0, height: 0.5, turn: [0, 0, 0], prismX: 0, prismY: 0, bounces: 8, gloss: 0.5 };
  const key = new Float64Array(12);
  const fadeLen = Math.round(sr * FADE_SEC);
  let fade = 0;
  let fresh = true;
  let w = 0;
  let perUnit = 0.3;
  let rand = rng(seed * 17 + 3);
  // zaps
  const zaps = [0, 1, 2].map(() => ({ age: 99, hz: 440, phase: 0 }));
  let zapAt = 0;

  let dryL = new Float32Array(128);
  let dryR = new Float32Array(128);

  function fill(t: Taps, snap: boolean, bpm: number): void {
    const sixteenth = 15 / Math.max(40, Math.min(240, bpm || 120));
    let sum = 0;
    let n = 0;
    for (let i = 0; i < tr.nHits; i++) {
      const o = i * HIT;
      let sec = tr.hits[o + 2]! * perUnit;
      if (snap) sec = Math.max(1, Math.round(sec / sixteenth)) * sixteenth;
      const at = Math.round(sec * sr);
      if (at < 1 || at >= size - 256) continue;
      const beam = tr.hits[o + 3]!;
      const g = tr.hits[o + 4]! * BEAM_GAIN[beam]!;
      const pan = Math.max(-1, Math.min(1, (tr.hits[o]! / BOX_W) * 2 - 1)) * 0.92;
      const th = ((pan + 1) * Math.PI) / 4;
      t.at[n] = at;
      t.line[n] = beam;
      t.l[n] = g * Math.cos(th);
      t.r[n] = g * Math.sin(th);
      sum += g * g;
      n++;
    }
    t.n = n;
    // many echoes mustn't mean a louder room
    const norm = 1.15 / Math.sqrt(Math.max(1, sum));
    for (let i = 0; i < n; i++) {
      t.l[i] = t.l[i]! * norm;
      t.r[i] = t.r[i]! * norm;
    }
  }

  function reset(): void {
    lines.forEach((l) => l.fill(0));
    low.reset();
    mid.reset();
    high.reset();
    bands.reset();
    level.reset();
    key.fill(NaN);
    now.n = next.n = 0;
    fade = w = 0;
    fresh = true;
    rand = rng(seed * 17 + 3);
    for (const z of zaps) z.age = 99;
    zapAt = 0;
  }

  function changed(v: number[]): boolean {
    let d = false;
    for (let i = 0; i < v.length; i++) {
      if (key[i] !== v[i]) d = true;
      key[i] = v[i]!;
    }
    return d;
  }
  const want: number[] = new Array<number>(12).fill(0);

  function process(blk: DspBlock): void {
    const n = blk.n;
    if (dryL.length < n) {
      dryL = new Float32Array(n);
      dryR = new Float32Array(n);
    }
    const p = blk.p;
    const heat = p[10]!;
    const snap = p[11]! > 0.5;
    if (fade === 0) {
      for (let i = 0; i < 10; i++) want[i] = p[i]!;
      want[10] = snap ? 1 : 0;
      want[11] = blk.bpm || 120;
      if (changed(want)) {
        box.aim = p[0]!;
        box.height = p[1]!;
        box.turn[0] = p[2]!;
        box.turn[1] = p[3]!;
        box.turn[2] = p[4]!;
        box.prismX = p[5]!;
        box.prismY = p[6]!;
        box.bounces = p[8]!;
        box.gloss = p[9]!;
        perUnit = secondsPerUnit(p[7]!, blk.bpm);
        trace(box, (SECONDS - 0.05) / perUnit, tr);
        fill(next, snap, blk.bpm);
        if (fresh) {
          const t = now;
          now = next;
          next = t;
          fresh = false;
        } else fade = fadeLen;
      }
    }
    const drive = 1 + heat * heat * 9;
    const makeup = 1 / Math.tanh(drive * 0.5) / 2;
    const inL = blk.in.L;
    const inR = blk.in.R;
    const oL = blk.out.L;
    const oR = blk.out.R;
    const la = lines[0]!;
    const lb = lines[1]!;
    const lc = lines[2]!;
    const ld = lines[3]!;
    for (let i = 0; i < n; i++) {
      const l = inL[i]!;
      const r = inR[i]!;
      let m = (l + r) * 0.5;
      bands.push(m);
      let z = 0;
      for (let k = 0; k < 3; k++) {
        const q = zaps[k]!;
        if (q.age >= 0.4) continue;
        const f = q.hz * (1 + 6 * Math.exp(-q.age * 38));
        q.phase += f / sr;
        q.phase -= Math.floor(q.phase);
        const env = Math.exp(-q.age * 14) * Math.min(1, q.age * 900);
        z += ((q.phase * 2 - 1) * 0.8 + (rand() * 2 - 1) * 0.3 * Math.exp(-q.age * 70)) * env * 0.3;
        q.age += 1 / sr;
      }
      // ages keep counting after the sound of it, for the pulse on the beam
      for (let k = 0; k < 3; k++) if (zaps[k]!.age >= 0.4 && zaps[k]!.age < 90) zaps[k]!.age += 1 / sr;
      dryL[i] = l + z;
      dryR[i] = r + z;
      m += z;
      if (heat > 0) m += (Math.tanh(m * drive) * makeup - m) * Math.min(1, heat * 2);
      la[w] = m;
      low.tick(m);
      lb[w] = low.low;
      mid.tick(m);
      lc[w] = mid.band;
      high.tick(m);
      ld[w] = high.high;
      let yl = 0;
      let yr = 0;
      for (let k = 0; k < now.n; k++) {
        const v = lines[now.line[k]!]![(w - now.at[k]!) & mask]!;
        yl += v * now.l[k]!;
        yr += v * now.r[k]!;
      }
      if (fade > 0) {
        let bl = 0;
        let br = 0;
        for (let k = 0; k < next.n; k++) {
          const v = lines[next.line[k]!]![(w - next.at[k]!) & mask]!;
          bl += v * next.l[k]!;
          br += v * next.r[k]!;
        }
        const t = 1 - fade / fadeLen;
        yl += (bl - yl) * t;
        yr += (br - yr) * t;
        if (--fade === 0) {
          const s = now;
          now = next;
          next = s;
        }
      }
      oL[i] = (l + z) * 0.82 + yl;
      oR[i] = (r + z) * 0.82 + yr;
      w = (w + 1) & mask;
    }
    level.run(dryL, dryR, oL, oR, n);
  }

  return {
    process,
    trigger(id, value) {
      if (id !== "zap") return;
      const q = zaps[zapAt]!;
      zapAt = (zapAt + 1) % 3;
      q.age = 0;
      q.phase = 0;
      q.hz = 440 * 2 ** ((ZAP_NOTES[Math.min(7, Math.max(0, Math.floor(value * 8)))]! - 69) / 12);
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      out[4] = perUnit;
      out[5] = now.n;
      for (let k = 0; k < 3; k++) {
        out[6 + k] = zaps[k]!.age;
        out[9 + k] = zaps[k]!.hz;
      }
    },
  };
}

const deg = (id: string, label: string, min: number, max: number, def: number, tip: string) => ({ id, label, min, max, def, unit: "°", tip });
const unitKnob = (id: string, label: string, def: number, tip: string) => ({ id, label, min: 0, max: 1, def, tip });

const def: DspDef = {
  id: "laser-box",
  name: "Laser Box",
  params: [
    deg("aim", "Aim", -75, 75, -23, "Where the emitter points"),
    unitKnob("height", "Height", 0.72, "Where the emitter sits"),
    deg("turn1", "Mirror 1", 0, 180, 40, "Turns the first mirror"),
    deg("turn2", "Mirror 2", 0, 180, 148, "Turns the second mirror"),
    deg("turn3", "Mirror 3", 0, 180, 150, "Turns the third mirror"),
    unitKnob("prismX", "Prism across", 0.37, "Where the prism stands. In the beam, it splits lows, mids and highs"),
    unitKnob("prismY", "Prism down", 0.4, "Where the prism stands, top to bottom"),
    { id: "size", label: "Box size", min: 0.125, max: 4, def: 0.75, scale: "log", unit: "beats", tip: "How long the beam takes to cross the box" },
    { id: "bounces", label: "Bounces", min: 1, max: 64, def: 18, scale: "int", tip: "How many walls each beam may touch: each is an echo" },
    unitKnob("gloss", "Gloss", 0.62, "How much of an echo survives the next bounce"),
    unitKnob("heat", "Heat", 0.2, "Drives what goes into the box"),
    { id: "snap", label: "Snap to beat", min: 0, max: 1, def: 1, scale: "toggle", tip: "Pull every echo to the nearest sixteenth" },
  ],
  triggers: [{ id: "zap", label: "Fire", tip: "Fires a zap into the box" }],
  meters: ["rms", "low", "mid", "high", "perUnit", "echoes", "zap1", "zap2", "zap3", "hz1", "hz2", "hz3"],
  tailSec: 9,
  create,
};

export default def;
