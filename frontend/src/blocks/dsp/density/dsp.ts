/**
 * Density: fewer or more hits, on the sixteenth grid. It listens all the time
 * and keeps the strength of the onset on each step of the last two bars.
 * Turned left, the weakest hits (and what rings after them) are left out first;
 * turned right, the strongest are struck twice. At the middle the sound passes
 * bit for bit.
 */
import type { DspDef } from "../../live-audio/types";
import { EnvelopeFollower } from "../lib/envelope";
import { Ramp } from "../lib/math";

export const DENSITY_STEPS = 32;
const LOOK = 0.003;
const RING = 1 << 17;

const def: DspDef = {
  id: "density",
  name: "Density",
  params: [{ id: "amount", label: "Density", min: -1, max: 1, def: 0, tip: "Left drops the weakest hits. Right doubles the strongest." }],
  meters: [...Array.from({ length: 16 }, (_, i) => `hit${i}`), ...Array.from({ length: 16 }, (_, i) => `state${i}`), "pos"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const fast = new EnvelopeFollower(sampleRate, 0.0008, 0.012);
    const slow = new EnvelopeFollower(sampleRate, 0.03, 0.09);
    const strength = new Float32Array(DENSITY_STEPS);
    /** -1 left out, 0 as it is, 1 doubled. */
    const state = new Int8Array(DENSITY_STEPS);
    const rl = new Float32Array(RING);
    const rr = new Float32Array(RING);
    const open = new Ramp(1);
    const twice = new Ramp(0);
    let w = 0;
    let heard = -1;
    let decided = -1;
    let max = 0;
    let pos = 0;
    const mod = (v: number) => ((v % DENSITY_STEPS) + DENSITY_STEPS) % DENSITY_STEPS;

    /** Who is left out or doubled this time round, from what is known. */
    const decide = (amount: number) => {
      let top = 0;
      for (let i = 0; i < DENSITY_STEPS; i++) top = Math.max(top, strength[i]!);
      const floor = Math.max(0.004, top * 0.12);
      let hits = 0;
      for (let i = 0; i < DENSITY_STEPS; i++) if (strength[i]! > floor) hits++;
      const take = Math.round(Math.abs(amount) * hits);
      let last = 0;
      // Twice round, so a step before the first hit inherits from the end of the loop.
      for (let k = 0; k < DENSITY_STEPS * 2; k++) {
        const i = k % DENSITY_STEPS;
        const s = strength[i]!;
        if (s <= floor) {
          state[i] = last < 0 ? -1 : 0;
          continue;
        }
        // Rank: how many hits are weaker (leaving out) or stronger (doubling).
        let ahead = 0;
        for (let j = 0; j < DENSITY_STEPS; j++) {
          const o = strength[j]!;
          if (o <= floor || j === i) continue;
          if (amount < 0 ? o < s || (o === s && j > i) : o > s || (o === s && j < i)) ahead++;
        }
        state[i] = ahead < take ? (amount < 0 ? -1 : 1) : 0;
        last = state[i]!;
      }
    };

    return {
      process(b) {
        const amount = b.p[0]!;
        const perSample = b.bpm / 60 / sampleRate;
        const step = 0.25 / perSample; // samples in a sixteenth
        const half = Math.min(RING - 256, Math.round(step / 2));
        const look = LOOK * sampleRate * perSample * 4;
        const fade = LOOK * sampleRate;
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          rl[w] = l;
          rr[w] = r;
          const at = (b.beat + i * perSample) * 4; // in sixteenths
          const now = Math.floor(at + 1e-7);
          if (now !== heard) {
            if (heard >= 0 && b.playing) strength[mod(heard)] = max;
            heard = now;
            max = 0;
          }
          const x = Math.max(Math.abs(l), Math.abs(r));
          const onset = fast.tick(x) - slow.tick(x);
          // An onset is counted only near the step's start.
          if (at - now < 0.5 && onset > max) max = onset;
          const ahead = Math.floor(at + look + 1e-7);
          if (ahead !== decided) {
            decided = ahead;
            if (amount !== 0) decide(amount);
          }
          const s = amount === 0 ? 0 : state[mod(decided)]!;
          if (amount === 0 && open.value === 1 && twice.value === 0) {
            b.out.L[i] = l;
            b.out.R[i] = r;
            w = (w + 1) & (RING - 1);
            continue;
          }
          open.to(s < 0 && b.playing ? 0 : 1, fade);
          twice.to(state[mod(now)] === 1 && amount > 0 && at - now >= 0.5 && b.playing ? 1 : 0, fade);
          const g = open.next();
          const t = twice.next();
          let ol = l * g;
          let or = r * g;
          if (t > 0) {
            const j = (w - half + RING) & (RING - 1);
            ol = ol * (1 - t) + rl[j]! * t;
            or = or * (1 - t) + rr[j]! * t;
          }
          b.out.L[i] = ol;
          b.out.R[i] = or;
          w = (w + 1) & (RING - 1);
        }
        pos = (((b.beat / 4) % 1) + 1) % 1;
      },
      reset() {
        fast.reset();
        slow.reset();
        strength.fill(0);
        state.fill(0);
        rl.fill(0);
        rr.fill(0);
        open.jump(1);
        twice.jump(0);
        w = 0;
        heard = decided = -1;
        max = 0;
      },
      meter(out) {
        // The bar that is playing.
        const bar = Math.floor(mod(heard) / 16) * 16;
        let top = 0.004;
        for (let i = 0; i < DENSITY_STEPS; i++) top = Math.max(top, strength[i]!);
        for (let i = 0; i < 16; i++) {
          out[i] = strength[bar + i]! / top;
          out[16 + i] = state[bar + i]!;
        }
        out[32] = pos;
      },
    };
  },
};

export default def;
