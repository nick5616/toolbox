/**
 * Groove steal: this lane opens and closes to another lane's rhythm. It follows
 * that lane live, and remembers the last bar it heard, so the rhythm carries on
 * when the other lane stops (muted, or resting).
 */
import type { DspDef, StereoBlock } from "../../live-audio/types";
import { EnvelopeFollower } from "../lib/envelope";
import { Ramp, clamp, smoothCoef } from "../lib/math";

/** Steps per bar the rhythm is remembered in. */
export const GROOVE_STEPS = 64;

const def: DspDef = {
  id: "groove-steal",
  name: "Groove steal",
  params: [
    { id: "amount", label: "Groove", min: 0, max: 1, def: 0, tip: "How completely the other rhythm takes over." },
    { id: "from", label: "From", min: 0, max: 7, def: 0, scale: "int", tip: "Whose rhythm." },
  ],
  meters: [...Array.from({ length: 16 }, (_, i) => `step${i}`), "gate", "pos"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const fast = new EnvelopeFollower(sampleRate, 0.002, 0.045);
    const table = new Float32Array(GROOVE_STEPS);
    const amount = new Ramp(0);
    const decay = 1 - smoothCoef(1.6, sampleRate);
    let top = 0;
    let gate = 1;
    let step = -1;
    let stepMax = 0;
    let quiet = 0;
    let pos = 0;
    let fresh = true;
    return {
      process(b) {
        if (fresh) {
          amount.jump(b.p[0]!);
          fresh = false;
        } else amount.to(b.p[0]!, 0.02 * sampleRate);
        const src: StereoBlock | undefined = b.aux[Math.round(b.p[1]!)];
        const perSample = b.bpm / 60 / sampleRate;
        const up = smoothCoef(0.002, sampleRate);
        const down = smoothCoef(0.012, sampleRate);
        for (let i = 0; i < b.n; i++) {
          const beat = b.beat + i * perSample;
          const s = ((Math.floor((beat / 4) * GROOVE_STEPS) % GROOVE_STEPS) + GROOVE_STEPS) % GROOVE_STEPS;
          if (s !== step) {
            if (step >= 0 && quiet < sampleRate * 0.5) table[step] = stepMax;
            step = s;
            stepMax = 0;
          }
          const x = src ? Math.max(Math.abs(src.L[i]!), Math.abs(src.R[i]!)) : 0;
          const e = fast.tick(x);
          top = Math.max(e, top * decay);
          quiet = x > 1e-3 ? 0 : quiet + 1;
          const heard = top > 2e-3 && quiet < sampleRate * 0.5 ? clamp(e / (top * 0.8), 0, 1) : -1;
          if (heard > stepMax) stepMax = heard;
          const want = !b.playing ? 1 : heard >= 0 ? heard : table[s]!;
          gate += (want - gate) * (want > gate ? up : down);
          const a = amount.next();
          // A little louder when open, to make up for the holes.
          const g = a === 0 ? 1 : 1 - a + a * gate * gate * 1.35;
          b.out.L[i] = b.in.L[i]! * g;
          b.out.R[i] = b.in.R[i]! * g;
        }
        pos = (((b.beat / 4) % 1) + 1) % 1;
      },
      reset() {
        fast.reset();
        table.fill(0);
        top = 0;
        gate = 1;
        step = -1;
        stepMax = 0;
        quiet = 0;
        fresh = true;
      },
      meter(out) {
        for (let k = 0; k < 16; k++) out[k] = Math.max(table[k * 4]!, table[k * 4 + 1]!, table[k * 4 + 2]!, table[k * 4 + 3]!);
        out[16] = gate;
        out[17] = pos;
      },
    };
  },
};

export default def;
