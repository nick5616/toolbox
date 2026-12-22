/** Look-ahead limiter: push into it for loudness, nothing gets over the ceiling. */
import type { DspDef } from "../../live-audio/types";
import { Limiter } from "../lib/limiter";
import { Ramp, dbToGain, gainToDb } from "../lib/math";

const def: DspDef = {
  id: "limiter",
  name: "Limiter",
  params: [
    { id: "drive", label: "Drive", min: 0, max: 24, def: 0, unit: "dB", tip: "Gain into the limiter." },
    { id: "ceiling", label: "Ceiling", min: -12, max: 0, def: -1, unit: "dB", tip: "Nothing comes out above this." },
    { id: "release", label: "Release", min: 0.02, max: 1, def: 0.12, scale: "log", unit: "s", tip: "How fast the level comes back." },
  ],
  meters: ["reductionDb"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const lim = new Limiter(sampleRate, 0.002);
    const drive = new Ramp(1);
    const inL = new Float32Array(128);
    const inR = new Float32Array(128);
    let fresh = true;
    let low = 1;
    return {
      process(b) {
        const g = dbToGain(b.p[0]!);
        if (fresh) drive.jump(g);
        else drive.to(g, b.n);
        fresh = false;
        for (let i = 0; i < b.n; i++) {
          const d = drive.next();
          inL[i] = b.in.L[i]! * d;
          inR[i] = b.in.R[i]! * d;
        }
        lim.process(inL, inR, b.out.L, b.out.R, b.n, dbToGain(b.p[1]!), b.p[2]!);
        low = Math.min(low, lim.gain);
      },
      reset() {
        lim.reset();
        fresh = true;
      },
      meter(out) {
        out[0] = gainToDb(low);
        low = 1;
      },
    };
  },
};

export default def;
