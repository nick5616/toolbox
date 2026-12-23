/**
 * Smear (Jam's stretch): the sound slows down without leaving the grid. A
 * second head reads what was just played more and more slowly, in soft grains
 * that droop a little in pitch and overlap into each other; letting go snaps
 * back to now.
 */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { OnePole } from "../lib/filters";
import { mulberry32, smoothCoef } from "../lib/math";

const BUFFER_SEC = 8;
const MAX_LAG_SEC = 6;
const GRAIN_SEC = 0.12;

const def: DspDef = {
  id: "smear",
  name: "Smear",
  params: [{ id: "amount", label: "Stretch", min: 0, max: 1, def: 0, tip: "Slows down and smears; let go and it is back with the song." }],
  meters: ["amount", "lag"],
  tailSec: 0.3,
  fair: false,
  create({ sampleRate, seed }) {
    const lines = [new DelayLine(BUFFER_SEC * sampleRate + 8), new DelayLine(BUFFER_SEC * sampleRate + 8)];
    const size = Math.round(GRAIN_SEC * sampleRate);
    const hop = size >> 1;
    const lp = [new OnePole(), new OnePole()];
    const follow = smoothCoef(0.008, sampleRate);
    let rand = mulberry32(seed);
    let a = 0;
    /** How far the slow head is behind, in samples. */
    let lag = 0;
    // two grains: how old each is, and how far back it started
    const age = [0, hop];
    const back = [2, 2];
    return {
      process(b) {
        const want = b.p[0]!;
        const cut = 18000 * Math.pow(0.3, want);
        lp[0]!.set(sampleRate, cut);
        lp[1]!.set(sampleRate, cut);
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          lines[0]!.write(l);
          lines[1]!.write(r);
          a += (want - a) * follow;
          if (a < 1e-4) {
            if (want === 0) a = 0;
            lag = 0;
            back[0] = back[1] = 2;
            lp[0]!.tick(l);
            lp[1]!.tick(r);
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          lag += 0.55 * a;
          if (lag > MAX_LAG_SEC * sampleRate) lag = 0.3 * sampleRate;
          const droop = 0.09 * a;
          let wl = 0;
          let wr = 0;
          for (let g = 0; g < 2; g++) {
            if (age[g]! >= size) {
              age[g] = 0;
              back[g] = 2 + lag + rand() * 0.02 * sampleRate * a;
            }
            const t = age[g]!;
            const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / size);
            const at = Math.max(2, back[g]! + t * droop);
            wl += lines[0]!.linear(at) * win;
            wr += lines[1]!.linear(at) * win;
            age[g] = t + 1;
          }
          const mix = Math.min(1, a * 2.2);
          b.out.L[i] = l * (1 - mix) + lp[0]!.tick(wl) * mix;
          b.out.R[i] = r * (1 - mix) + lp[1]!.tick(wr) * mix;
        }
      },
      reset() {
        lines[0]!.reset();
        lines[1]!.reset();
        lp[0]!.reset();
        lp[1]!.reset();
        rand = mulberry32(seed);
        a = lag = 0;
        age[0] = 0;
        age[1] = hop;
        back[0] = back[1] = 2;
      },
      meter(out) {
        out[0] = a;
        out[1] = lag / sampleRate;
      },
    };
  },
};

export default def;
