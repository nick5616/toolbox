/**
 * Squeeze (Jam's body): pressed, the sound gets denser and louder inside (hard
 * compression, saturation, a tiny hollow resonance and a darker top); let go,
 * it pushes back with a short swell that opens wide.
 */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { EnvelopeFollower } from "../lib/envelope";
import { OnePole } from "../lib/filters";
import { softClip, smoothCoef } from "../lib/math";

const def: DspDef = {
  id: "squeeze",
  name: "Squeeze",
  params: [{ id: "amount", label: "Squeeze", min: 0, max: 1, def: 0, tip: "Denser and louder inside; it pushes back when you let go." }],
  meters: ["amount", "push"],
  tailSec: 0.4,
  fair: false,
  create({ sampleRate }) {
    const env = new EnvelopeFollower(sampleRate, 0.002, 0.09);
    const lpL = new OnePole();
    const lpR = new OnePole();
    const lineL = new DelayLine(sampleRate * 0.02);
    const lineR = new DelayLine(sampleRate * 0.02);
    const d1 = Math.round(sampleRate * 0.0061);
    const d2 = Math.round(sampleRate * 0.0097);
    const follow = smoothCoef(0.006, sampleRate);
    const fall = Math.exp(-1 / (0.2 * sampleRate));
    let a = 0;
    let push = 0;
    let was = 0;
    return {
      process(b) {
        const want = b.p[0]!;
        if (want < was) push = Math.min(1, push + (was - want));
        was = want;
        lpL.set(sampleRate, 19000 * Math.pow(0.22, want));
        lpR.set(sampleRate, 19000 * Math.pow(0.22, want));
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          a += (want - a) * follow;
          push *= fall;
          if (a < 1e-5 && push < 1e-4) {
            a = want === 0 ? 0 : a;
            lineL.write(0);
            lineR.write(0);
            lpL.tick(l);
            lpR.tick(r);
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          const e = env.tick(Math.max(Math.abs(l), Math.abs(r)));
          const thr = 0.16;
          const gain = e > thr ? Math.pow(thr / e, 0.7 * a) : 1;
          const drive = gain * (1 + 1.9 * a);
          let wl = lpL.tick(softClip(l * drive, 0.45));
          let wr = lpR.tick(softClip(r * drive, 0.45));
          // the hollow inside: two tiny walls, crossed
          const bl = lineL.at(d1);
          const br = lineR.at(d2);
          lineL.write(wl + br * 0.5 * a);
          lineR.write(wr + bl * 0.5 * a);
          wl += br * 0.42 * a;
          wr += bl * 0.42 * a;
          const mid = (wl + wr) / 2;
          const side = ((wl - wr) / 2) * (1 - 0.6 * a + 1.8 * push);
          const out = 1 + 0.15 * a + 0.9 * push;
          const mix = Math.min(1, a * 10 + push * 6);
          b.out.L[i] = l * (1 - mix) + softClip((mid + side) * out, 0.8) * mix;
          b.out.R[i] = r * (1 - mix) + softClip((mid - side) * out, 0.8) * mix;
        }
      },
      reset() {
        env.reset();
        lpL.reset();
        lpR.reset();
        lineL.reset();
        lineR.reset();
        a = push = was = 0;
      },
      meter(out) {
        out[0] = a;
        out[1] = push;
      },
    };
  },
};

export default def;
