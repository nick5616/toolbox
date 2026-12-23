/**
 * Shed (Jam's shake): pieces of the last few bars come loose and fall back on
 * the sixteenth grid, some backwards, scattered left and right. Which pieces is
 * decided by the seed, so a replay sheds the same ones.
 */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { mulberry32, smoothCoef } from "../lib/math";

const HISTORY_SEC = 6;
const VOICES = 6;

interface Voice {
  on: boolean;
  t: number;
  len: number;
  back: number;
  gl: number;
  gr: number;
  reverse: boolean;
}

const def: DspDef = {
  id: "shed",
  name: "Shed",
  params: [{ id: "amount", label: "Shake", min: 0, max: 1, def: 0, tip: "Shakes pieces loose; they fall back in time." }],
  meters: ["amount", "pieces"],
  tailSec: 1,
  fair: false,
  create({ sampleRate, seed }) {
    const lines = [new DelayLine(HISTORY_SEC * sampleRate + 8), new DelayLine(HISTORY_SEC * sampleRate + 8)];
    const voices: Voice[] = Array.from({ length: VOICES }, () => ({ on: false, t: 0, len: 1, back: 2, gl: 0, gr: 0, reverse: false }));
    const follow = smoothCoef(0.01, sampleRate);
    const edge = Math.round(0.004 * sampleRate);
    let rand = mulberry32(seed);
    let a = 0;
    let last = -1;
    return {
      process(b) {
        const want = b.p[0]!;
        const perSample = b.bpm / 60 / sampleRate;
        const step = Math.max(edge * 4, Math.round(sampleRate * (15 / Math.max(30, b.bpm))));
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          lines[0]!.write(l);
          lines[1]!.write(r);
          a += (want - a) * follow;
          if (a < 1e-4 && want === 0) a = 0;
          const at = Math.floor((b.beat + i * perSample) * 4 + 1e-6);
          if (b.playing && at !== last) {
            last = at;
            if (a > 0.02 && rand() < 0.25 + a * 0.75) {
              const v = voices.find((x) => !x.on);
              const many = 1 + Math.floor(rand() * 8);
              const long = rand() < 0.25;
              const pan = rand() * 2 - 1;
              const reverse = rand() < 0.3;
              if (v) {
                v.on = true;
                v.t = 0;
                v.len = Math.min(step * (long ? 2 : 1), HISTORY_SEC * sampleRate * 0.3);
                v.back = Math.min(step * (many + 1), HISTORY_SEC * sampleRate - v.len - 8);
                v.gl = Math.cos(((pan + 1) * Math.PI) / 4);
                v.gr = Math.sin(((pan + 1) * Math.PI) / 4);
                v.reverse = reverse;
              }
            }
          }
          let wl = 0;
          let wr = 0;
          let any = false;
          for (const v of voices) {
            if (!v.on) continue;
            any = true;
            // forwards keeps its distance; backwards walks away twice as fast
            const d = v.reverse ? v.back - v.len + 2 * v.t : v.back;
            const g = Math.min(1, v.t / edge, (v.len - v.t) / edge);
            wl += lines[0]!.at(Math.max(1, Math.round(d))) * g * v.gl;
            wr += lines[1]!.at(Math.max(1, Math.round(d))) * g * v.gr;
            if (++v.t >= v.len) v.on = false;
          }
          if (a === 0 && !any) {
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          const dry = 1 - 0.4 * a;
          const wet = 0.95 * Math.min(1, a * 3 + (any ? 0.3 : 0));
          b.out.L[i] = l * dry + wl * wet;
          b.out.R[i] = r * dry + wr * wet;
        }
      },
      reset() {
        lines[0]!.reset();
        lines[1]!.reset();
        for (const v of voices) v.on = false;
        rand = mulberry32(seed);
        a = 0;
        last = -1;
      },
      meter(out) {
        out[0] = a;
        out[1] = voices.filter((v) => v.on).length;
      },
    };
  },
};

export default def;
