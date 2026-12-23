/**
 * Tension: one lever for four things at once. As it rises the lows leave, the
 * picture widens, a room fills, and past a third a drum hit (from the lanes on
 * `aux`, else the mix) is rolled ever faster on the beat. At nothing it is out
 * of the way in 2 ms, so a release on a downbeat lands clean on that sample.
 * The parameter is in whole per cent and stepped, so no glide can blur that
 * sample; the device smooths the rise itself.
 */
import type { DspDef } from "../../live-audio/types";
import { Fdn } from "../lib/fdn";
import { Svf } from "../lib/filters";
import { Ramp, clamp, softClip } from "../lib/math";

const ROLL_FROM = 0.35;
/** Rolls per beat by how far the lever is past the point they start. */
export const rollPerBeat = (amount: number): number => (amount < 0.55 ? 2 : amount < 0.78 ? 4 : 8);

const def: DspDef = {
  id: "tension",
  name: "Tension",
  params: [{ id: "amount", label: "Tension", min: 0, max: 100, def: 0, scale: "int", tip: "Filter, room, width and a drum roll, on one lever." }],
  meters: ["amount", "roll", "cutoffHz"],
  tailSec: 0.3,
  fair: false,
  create({ sampleRate }) {
    const hp = [new Svf(), new Svf()];
    const fdn = new Fdn(sampleRate);
    fdn.set({ size: 1.3, decay: 2.6, brightness: 0.75, lowCut: 0.4 });
    const amount = new Ramp(0);
    // How much of the processed sound is heard: falls in 2 ms at release.
    const live = new Ramp(0);
    const sliceL = new Float32Array(sampleRate);
    const sliceR = new Float32Array(sampleRate);
    let have = 0;
    let want = 0;
    let recording = false;
    let lastBeat = -1;
    let hit = 0;
    let flash = 0;
    let hz = 20;
    let fresh = true;
    let held = 0;
    return {
      process(b) {
        const target = b.p[0]! / 100;
        if (fresh) {
          amount.jump(target);
          live.jump(target > 0 ? 1 : 0);
          fresh = false;
        } else {
          if (target <= 0) amount.jump(amount.value);
          else amount.to(target, 0.02 * sampleRate);
          live.to(target > 0 ? 1 : 0, (target > 0 ? 0.01 : 0.002) * sampleRate);
        }
        if (target > 0) held = target;
        if (live.value === 0 && live.end === 0) {
          b.out.L.set(b.in.L);
          b.out.R.set(b.in.R);
          if (held > 0) {
            for (const f of hp) f.reset();
            fdn.reset();
            have = 0;
            recording = false;
            held = 0;
            amount.jump(0);
          }
          return;
        }
        const perSample = b.bpm / 60 / sampleRate;
        const a0 = target > 0 ? amount.skip(b.n) : held;
        const per = rollPerBeat(a0);
        hz = 20 * Math.pow(1400 / 20, Math.pow(a0, 1.4));
        const g = Svf.coef(sampleRate, hz);
        const k = 1 / (0.7 + a0 * a0 * 1.6);
        for (const f of hp) f.setGK(g, k);
        const width = 1 + a0 * 0.9;
        const send = a0 * a0;
        const room = a0 * 0.55;
        const rollGain = clamp((a0 - ROLL_FROM) / (1 - ROLL_FROM), 0, 1);
        const aux = b.aux;
        for (let i = 0; i < b.n; i++) {
          const xl = b.in.L[i]!;
          const xr = b.in.R[i]!;
          hp[0]!.tick(xl);
          hp[1]!.tick(xr);
          let l = hp[0]!.high;
          let r = hp[1]!.high;
          const mid = 0.5 * (l + r);
          const side = 0.5 * (l - r) * width;
          l = mid + side;
          r = mid - side;
          fdn.tick(l * send, r * send);
          l += fdn.left * room;
          r += fdn.right * room;

          // The roll: catch the hit on a beat, then strike it again and again.
          const beat = b.beat + i * perSample;
          const whole = Math.floor(beat + 1e-7);
          if (b.playing && whole !== lastBeat) {
            if (lastBeat >= 0 && whole === lastBeat + 1 && rollGain > 0 && !recording && have === 0) {
              recording = true;
              want = Math.min(sliceL.length, Math.round((0.5 * sampleRate * 60) / Math.max(40, b.bpm)));
              have = 0;
            }
            lastBeat = whole;
          }
          if (recording) {
            let dl = 0;
            let dr = 0;
            for (let c = 0; c < aux.length; c++) {
              dl += aux[c]!.L[i]!;
              dr += aux[c]!.R[i]!;
            }
            sliceL[have] = aux.length ? dl : xl;
            sliceR[have] = aux.length ? dr : xr;
            if (++have >= want) recording = false;
          }
          if (rollGain > 0 && !recording && have > 0) {
            const phase = beat * per;
            const since = (phase - Math.floor(phase)) / per / perSample;
            const len = Math.min(have, Math.round(1 / per / perSample));
            const pos = Math.floor(since);
            if (pos < len) {
              const edge = Math.min(1, pos / 48, (len - pos) / 96);
              const v = rollGain * 0.85 * edge;
              l += sliceL[pos]! * v;
              r += sliceR[pos]! * v;
              if (pos < 64) hit = rollGain;
            }
          }
          const w = live.next();
          b.out.L[i] = w === 1 ? softClip(l, 0.92) : xl * (1 - w) + softClip(l, 0.92) * w;
          b.out.R[i] = w === 1 ? softClip(r, 0.92) : xr * (1 - w) + softClip(r, 0.92) * w;
        }
        flash = hit;
        hit *= Math.exp(-b.n / (0.06 * sampleRate));
      },
      reset() {
        for (const f of hp) f.reset();
        fdn.reset();
        have = 0;
        recording = false;
        lastBeat = -1;
        hit = flash = 0;
        held = 0;
        fresh = true;
      },
      meter(out) {
        out[0] = live.end > 0 ? amount.value : 0;
        out[1] = flash;
        out[2] = live.end > 0 ? hz : 20;
      },
    };
  },
};

export default def;
