/**
 * Spill: knock the bar over. The hits of the last bar are picked up and dropped
 * like marbles: each bounces in shrinking steps and every one comes to rest on
 * the same instant, the next downbeat, where the song carries on untouched.
 * Tilting the floor bunches the bounces early or late without moving that
 * instant. Where they fall is seeded, so a take spills the same way twice.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { mulberry32 } from "../lib/math";
import { copy, Ring } from "../deep-lib";

export const MARBLES = 10;
/** Meters: progress 0..1 (0 = standing), count, tilt, last hit strength, then 10 heights and 10 landings. */
export const SPILL_METERS = 4 + MARBLES * 2;

interface Hit {
  from: number;
  loud: number;
}
interface Click {
  at: number;
  marble: number;
  gain: number;
  rate: number;
}

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const tape = new Ring(Math.ceil(sr * 10));
  let rand = mulberry32(seed + 3);
  let clicks: Click[] = [];
  let next = 0;
  let hits: Hit[] = [];
  let pending = 0;
  let t = -1; // samples into the spill
  let length = 0;
  let count = 0;
  let strength = 0;
  let knocks = 0;
  const voices = Array.from({ length: 8 }, () => ({ from: 0, age: 0, len: 0, gain: 0, rate: 1, pan: 0 }));
  const paths: number[][] = Array.from({ length: MARBLES }, () => []);
  const flash = new Float32Array(MARBLES);

  function reset(): void {
    tape.reset();
    rand = mulberry32(seed + 3);
    clicks = [];
    hits = [];
    next = pending = count = knocks = 0;
    t = -1;
    length = 0;
    strength = 0;
    for (const v of voices) v.len = 0;
    for (const p of paths) p.length = 0;
    flash.fill(0);
  }

  /** The loudest attacks in the last bar, by sixteenths, in their own order. */
  function pick(bar: number): Hit[] {
    const step = bar / 16;
    const from = tape.w - Math.round(bar);
    const found: Array<Hit & { rise: number; i: number }> = [];
    let prev = 0;
    for (let i = 0; i < 16; i++) {
      const a = Math.round(from + i * step);
      let best = 0;
      let at = a;
      let e = 0;
      for (let k = 0; k < step; k += 8) {
        const s = a + k;
        if (s < 0) continue;
        const x = Math.abs(tape.read(tape.L, s)) + Math.abs(tape.read(tape.R, s));
        e += x * x;
        if (x > best * 1.6 && x > 0.05) {
          best = x;
          at = s;
        }
      }
      e = Math.sqrt(e / (step / 8));
      found.push({ from: Math.max(0, at - 48), loud: e, rise: e - prev * 0.6, i });
      prev = e;
    }
    return found
      .filter((h) => h.loud > 0.01)
      .sort((a, b) => b.rise - a.rise || a.i - b.i)
      .slice(0, MARBLES)
      .sort((a, b) => a.i - b.i);
  }

  function spill(samples: number, bar: number, tilt: number, bounce: number, force: number): void {
    hits = pick(bar);
    if (!hits.length) return;
    knocks++;
    length = samples;
    t = 0;
    count = hits.length;
    clicks = [];
    const e = 0.5 + 0.34 * bounce;
    const bend = Math.pow(2, -tilt * 1.3);
    hits.forEach((_, m) => {
      // when this one first lands, as a share of the whole fall
      const first = Math.min(0.7, (m / hits.length) * 0.45 + rand() * 0.3 * force);
      let left = (1 - first) * samples;
      const path = paths[m]!;
      path.length = 0;
      let gap = left * (1 - e);
      let gain = 1;
      let k = 0;
      while (left > 0.03 * sr && k < 24) {
        const u = (samples - left) / samples;
        // the floor's tilt bends time between the two ends, which stay put
        const at = Math.round(Math.pow(u, bend) * samples);
        clicks.push({ at, marble: m, gain: gain * (k === 0 ? 1 : 0.9), rate: 1 + k * 0.012 });
        path.push(at);
        left -= gap;
        gap = Math.max(0.018 * sr, gap * e);
        gain *= 0.55 + 0.4 * e;
        k++;
      }
      path.push(samples);
    });
    clicks.sort((a, b) => a.at - b.at || a.marble - b.marble);
    next = 0;
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const tilt = p[0]!;
    const bounce = p[1]!;
    if (!b.playing) {
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    const bar = 4 / perSample;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      tape.push(l, r);
      const beat = b.beat + i * perSample;
      if (pending > 0 && t < 0) {
        let samples = Math.round((Math.ceil(beat / 4 + 1e-6) * 4 - beat) / perSample);
        // too little room to fall: use the bar after as well
        if (samples < (1.5 / perSample) * 1) samples += Math.round(bar);
        spill(samples, bar, tilt, bounce, pending);
        pending = 0;
      }
      let yl = l;
      let yr = r;
      for (let m = 0; m < MARBLES; m++) flash[m] = flash[m]! * 0.9995;
      if (t >= 0) {
        while (next < clicks.length && clicks[next]!.at <= t) {
          const c = clicks[next++]!;
          let v = voices[0]!;
          for (const x of voices) {
            if (x.age >= x.len) {
              v = x;
              break;
            }
            if (x.len - x.age < v.len - v.age) v = x;
          }
          v.from = hits[c.marble]!.from;
          v.age = 0;
          v.len = Math.round(0.085 * sr);
          v.gain = c.gain;
          v.rate = c.rate;
          v.pan = ((c.marble / Math.max(1, count - 1)) * 2 - 1) * 0.55;
          flash[c.marble] = c.gain;
          strength = c.gain;
        }
        let ml = 0;
        let mr = 0;
        for (const v of voices) {
          if (v.age >= v.len) continue;
          const env = Math.min(1, (v.age + 1) / 48, (v.len - v.age) / (v.len * 0.6));
          const at = v.from + v.age * v.rate;
          const g = v.gain * env;
          ml += tape.read(tape.L, at) * g * (1 - Math.max(0, v.pan));
          mr += tape.read(tape.R, at) * g * (1 + Math.min(0, v.pan));
          v.age++;
        }
        // out in 3 ms, back in the last 3 ms: whole again on the downbeat itself
        const edge = Math.round(0.003 * sr);
        const k = Math.min(1, t / edge, (length - t) / edge);
        yl = l + (Math.tanh(ml) - l) * k;
        yr = r + (Math.tanh(mr) - r) * k;
        if (++t >= length) {
          t = -1;
          for (const v of voices) v.len = 0;
        }
      }
      b.out.L[i] = yl;
      b.out.R[i] = yr;
    }
  }

  return {
    process,
    reset,
    trigger(id, value) {
      if (id === "knock" && t < 0) pending = Math.max(0.2, value || 1);
    },
    meter(out) {
      out[0] = t < 0 ? 0 : Math.max(1e-4, t / length);
      out[1] = t < 0 ? 0 : count;
      out[2] = knocks;
      out[3] = strength;
      for (let m = 0; m < MARBLES; m++) {
        let h = 0;
        const path = paths[m]!;
        if (t >= 0 && m < count && path.length) {
          let k = 0;
          while (k < path.length && path[k]! <= t) k++;
          const from = k ? path[k - 1]! : 0;
          const to = path[k] ?? length;
          const u = (t - from) / Math.max(1, to - from);
          // the first leg is the fall off the table, the rest are hops
          h = k === 0 ? 1 - u * u : 4 * u * (1 - u) * Math.min(1, (to - from) / (0.5 * sr));
        }
        out[4 + m] = h;
        out[4 + MARBLES + m] = flash[m]!;
      }
    },
  };
}

const def: DspDef = {
  id: "spill",
  name: "Spill",
  params: [
    { id: "tilt", label: "Floor tilt", min: -1, max: 1, def: 0, tip: "Which end of the fall the hits bunch at." },
    { id: "bounce", label: "Bounce", min: 0, max: 1, def: 0.55, tip: "Hard floor or soft." },
  ],
  triggers: [{ id: "knock", label: "Knock it over", tip: "The last bar falls and settles on the next downbeat." }],
  meters: Array.from({ length: SPILL_METERS }, (_, i) => `m${i}`),
  tailSec: 0.1,
  fair: false,
  create,
};
export default def;
