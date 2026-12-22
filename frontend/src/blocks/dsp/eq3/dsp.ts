/** Three-band DJ equaliser: Linkwitz-Riley splits, so a band turned fully down is gone. */
import type { DspDef } from "../../live-audio/types";
import { Biquad, LR4 } from "../lib/filters";
import { Ramp, dbToGain } from "../lib/math";

const KILL = -36;
const gainOf = (db: number): number => (db <= KILL ? 0 : dbToGain(db));

const def: DspDef = {
  id: "eq3",
  name: "EQ",
  params: [
    { id: "low", label: "Low", min: KILL, max: 9, def: 0, unit: "dB", tip: "Below 250 Hz. All the way down removes it." },
    { id: "mid", label: "Mid", min: KILL, max: 9, def: 0, unit: "dB", tip: "250 Hz to 3 kHz. All the way down removes it." },
    { id: "high", label: "High", min: KILL, max: 9, def: 0, unit: "dB", tip: "Above 3 kHz. All the way down removes it." },
  ],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const chans = [0, 1].map(() => ({
      first: new LR4(sampleRate, 250),
      second: new LR4(sampleRate, 3000),
      // The low band gets the second split's phase turn, so the bands add up flat.
      align: new Biquad().set("allpass", sampleRate, 3000, Math.SQRT1_2),
    }));
    const g = [new Ramp(1), new Ramp(1), new Ramp(1)];
    let fresh = true;
    return {
      process(b) {
        for (let k = 0; k < 3; k++) {
          if (fresh) g[k]!.jump(gainOf(b.p[k]!));
          else g[k]!.to(gainOf(b.p[k]!), b.n);
        }
        fresh = false;
        const lo = g[0]!;
        const mi = g[1]!;
        const hi = g[2]!;
        const L = chans[0]!;
        const R = chans[1]!;
        for (let i = 0; i < b.n; i++) {
          const a = lo.next();
          const m = mi.next();
          const h = hi.next();
          for (let c = 0; c < 2; c++) {
            const ch = c === 0 ? L : R;
            const x = (c === 0 ? b.in.L : b.in.R)[i]!;
            ch.first.tick(x);
            ch.second.tick(ch.first.high);
            (c === 0 ? b.out.L : b.out.R)[i] = a * ch.align.tick(ch.first.low) + m * ch.second.low + h * ch.second.high;
          }
        }
      },
      reset() {
        for (const c of chans) {
          c.first.reset();
          c.second.reset();
          c.align.reset();
        }
        fresh = true;
      },
    };
  },
};

export default def;
