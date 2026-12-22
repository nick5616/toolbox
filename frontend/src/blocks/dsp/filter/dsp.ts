/** One knob: left of centre is a low-pass closing, right is a high-pass opening. */
import type { DspDef } from "../../live-audio/types";
import { Svf } from "../lib/filters";
import { Ramp, clamp, softClip } from "../lib/math";

const DEAD = 0.02;

const def: DspDef = {
  id: "filter",
  name: "Filter",
  params: [
    { id: "amount", label: "Filter", min: -1, max: 1, def: 0, tip: "Left removes the highs, right removes the lows, centre is off." },
    { id: "res", label: "Resonance", min: 0, max: 1, def: 0.25, tip: "A peak at the cutoff." },
  ],
  meters: ["cutoffHz"],
  tailSec: 0.3,
  fair: false,
  create({ sampleRate }) {
    const lp = [new Svf(), new Svf(), new Svf(), new Svf()];
    const hp = [new Svf(), new Svf(), new Svf(), new Svf()];
    const amount = new Ramp(0);
    const res = new Ramp(0.25);
    let fresh = true;
    let hz = 20000;
    return {
      process(b) {
        if (fresh) {
          amount.jump(b.p[0]!);
          res.jump(b.p[1]!);
          fresh = false;
        } else {
          amount.to(b.p[0]!, b.n);
          res.to(b.p[1]!, b.n);
        }
        // Coefficients every 8 samples: fine enough to sweep without steps.
        for (let at = 0; at < b.n; at += 8) {
          const n = Math.min(8, b.n - at);
          const a = amount.skip(n);
          const r = res.skip(n);
          const down = clamp((-a - DEAD) / (1 - DEAD), 0, 1);
          const up = clamp((a - DEAD) / (1 - DEAD), 0, 1);
          const lpHz = 20000 * Math.pow(60 / 20000, down);
          const hpHz = 20 * Math.pow(8000 / 20, up);
          hz = a < 0 ? lpHz : hpHz;
          // Two stages: a fixed one and a resonant one.
          const q2 = 0.7 + r * r * 9;
          const gl = Svf.coef(sampleRate, lpHz);
          const gh = Svf.coef(sampleRate, hpHz);
          for (let c = 0; c < 2; c++) {
            lp[c]!.setGK(gl, 1 / 0.6);
            lp[c + 2]!.setGK(gl, 1 / q2);
            hp[c]!.setGK(gh, 1 / 0.6);
            hp[c + 2]!.setGK(gh, 1 / q2);
          }
          // How far into each side: the dry sound hands over across the first 6% of travel.
          const wl = clamp(-a / 0.08, 0, 1);
          const wh = clamp(a / 0.08, 0, 1);
          const trim = 1 / (1 + r * r * 0.8);
          for (let i = at; i < at + n; i++) {
            for (let c = 0; c < 2; c++) {
              const x = (c === 0 ? b.in.L : b.in.R)[i]!;
              lp[c]!.tick(x);
              lp[c + 2]!.tick(lp[c]!.low);
              hp[c]!.tick(x);
              hp[c + 2]!.tick(hp[c]!.high);
              const wet = wl > 0 ? lp[c + 2]!.low : hp[c + 2]!.high;
              const w = wl > 0 ? wl : wh;
              (c === 0 ? b.out.L : b.out.R)[i] = w === 0 ? x : x * (1 - w) + softClip(wet * trim, 0.9) * w;
            }
          }
        }
      },
      reset() {
        for (const f of [...lp, ...hp]) f.reset();
        fresh = true;
      },
      meter(out) {
        out[0] = hz;
      },
    };
  },
};

export default def;
