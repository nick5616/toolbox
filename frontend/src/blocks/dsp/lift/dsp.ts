/**
 * Lift (Jam's body held up, or pulled apart): lifted, it loses its low end and
 * floats, with a little air on top; pulled apart it spreads wide. The `land`
 * trigger is the drop: everything arrives at once with a short punch underneath.
 */
import type { DspDef } from "../../live-audio/types";
import { Biquad, Svf } from "../lib/filters";
import { softClip, smoothCoef } from "../lib/math";

const def: DspDef = {
  id: "lift",
  name: "Lift",
  params: [
    { id: "amount", label: "Lift", min: 0, max: 1, def: 0, tip: "Takes the low end away so it floats." },
    { id: "apart", label: "Apart", min: 0, max: 1, def: 0, tip: "Spreads left and right away from each other." },
  ],
  triggers: [{ id: "land", label: "Land", tip: "Everything arrives with a punch underneath." }],
  meters: ["amount", "apart", "land"],
  tailSec: 0.5,
  fair: false,
  create({ sampleRate }) {
    const hp = [new Svf(), new Svf(), new Svf(), new Svf()];
    const air = [new Biquad(), new Biquad()];
    const thump = [new Biquad(), new Biquad()];
    air[0]!.set("highshelf", sampleRate, 7000, 0.7, 4);
    air[1]!.set("highshelf", sampleRate, 7000, 0.7, 4);
    thump[0]!.set("lowshelf", sampleRate, 110, 0.7, 6);
    thump[1]!.set("lowshelf", sampleRate, 110, 0.7, 6);
    const follow = smoothCoef(0.008, sampleRate);
    const fall = Math.exp(-1 / (0.16 * sampleRate));
    let a = 0;
    let apart = 0;
    let land = 0;
    return {
      process(b) {
        const want = b.p[0]!;
        const wide = b.p[1]!;
        const f = 22 * Math.pow(32, want);
        for (const s of hp) s.set(sampleRate, f, 0.72);
        for (let i = 0; i < b.n; i++) {
          let l = b.in.L[i]!;
          let r = b.in.R[i]!;
          a += (want - a) * follow;
          apart += (wide - apart) * follow;
          if (a < 1e-4 && want === 0) a = 0;
          if (apart < 1e-4 && wide === 0) apart = 0;
          // The filters and shelves always run, so coming in never clicks.
          hp[0]!.tick(l);
          hp[1]!.tick(hp[0]!.high);
          hp[2]!.tick(r);
          hp[3]!.tick(hp[2]!.high);
          const al = air[0]!.tick(l);
          const ar = air[1]!.tick(r);
          const tl = thump[0]!.tick(l);
          const tr = thump[1]!.tick(r);
          if (a > 0) {
            const k = Math.min(1, a * 8);
            l = l * (1 - k) + (hp[1]!.high + (al - l) * a) * k;
            r = r * (1 - k) + (hp[3]!.high + (ar - r) * a) * k;
          }
          if (apart > 0) {
            const mid = (l + r) / 2;
            const side = ((l - r) / 2) * (1 + 1.6 * apart);
            l = mid + side;
            r = mid - side;
          }
          if (land > 1e-4) {
            l = softClip(l + ((tl - b.in.L[i]!) * 0.9 + b.in.L[i]! * 0.2) * land, 0.85);
            r = softClip(r + ((tr - b.in.R[i]!) * 0.9 + b.in.R[i]! * 0.2) * land, 0.85);
            land *= fall;
          } else land = 0;
          b.out.L[i] = l;
          b.out.R[i] = r;
        }
      },
      trigger(id, value) {
        if (id === "land") land = Math.max(0, Math.min(1, value));
      },
      reset() {
        for (const x of [...hp, ...air, ...thump]) x.reset();
        a = apart = land = 0;
      },
      meter(out) {
        out[0] = a;
        out[1] = apart;
        out[2] = land;
      },
    };
  },
};

export default def;
