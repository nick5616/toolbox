/** Stereo width by mid and side, with the bass kept in the middle. */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { OnePole } from "../lib/filters";
import { Ramp } from "../lib/math";

const def: DspDef = {
  id: "width",
  name: "Width",
  params: [
    { id: "width", label: "Width", min: 0, max: 2, def: 1, tip: "0 is mono, 1 as recorded, 2 twice as wide." },
    { id: "bass", label: "Mono below", min: 20, max: 400, def: 120, scale: "log", unit: "Hz", tip: "Stereo below this is folded to the middle when widening." },
    { id: "spread", label: "Spread", min: 0, max: 1, def: 0, tip: "Gives a mono sound sides, without changing its mono sum." },
  ],
  meters: ["mid", "side"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const lo = [new OnePole(), new OnePole()];
    const line = new DelayLine(Math.ceil(sampleRate * 0.02) + 8);
    const air = new OnePole().set(sampleRate, 250);
    const width = new Ramp(1);
    const spread = new Ramp(0);
    const d = Math.round(sampleRate * 0.0113);
    let m = 0;
    let s = 0;
    let fresh = true;
    return {
      process(b) {
        if (fresh) {
          width.jump(b.p[0]!);
          spread.jump(b.p[2]!);
          fresh = false;
        } else {
          width.to(b.p[0]!, b.n);
          spread.to(b.p[2]!, b.n);
        }
        for (const f of lo) f.set(sampleRate, b.p[1]!);
        for (let i = 0; i < b.n; i++) {
          const mid = 0.5 * (b.in.L[i]! + b.in.R[i]!);
          let side = 0.5 * (b.in.L[i]! - b.in.R[i]!);
          const w = width.next();
          const sp = spread.next();
          const low = lo[1]!.tick(lo[0]!.tick(side));
          // At width 1 nothing is touched.
          side = side * w + low * Math.min(0, 1 - w);
          line.write(mid);
          const t = line.at(d);
          side += (t - air.tick(t)) * sp * 0.7;
          b.out.L[i] = mid + side;
          b.out.R[i] = mid - side;
          m += (Math.abs(mid) - m) * 0.001;
          s += (Math.abs(side) - s) * 0.001;
        }
      },
      reset() {
        for (const f of lo) f.reset();
        air.reset();
        line.reset();
        m = s = 0;
        fresh = true;
      },
      meter(out) {
        out[0] = m;
        out[1] = s;
      },
    };
  },
};

export default def;
