/**
 * Trade: two sides swapped by frequency. Every lane of side A keeps what is
 * below the split and every lane of side B what is above it (flip swaps them),
 * so as the split is dragged down the spectrum B's highs arrive over A's lows.
 * The two halves are a fourth-order Linkwitz-Riley pair: a sound put through
 * both adds back up flat. Off, it passes the sound bit for bit.
 *
 * The meter is the lane's own spectrum (the picture of the two sides).
 */
import type { DspDef } from "../../live-audio/types";
import { FFT } from "../lib/fft";
import { Svf } from "../lib/filters";
import { Ramp, clamp, hann } from "../lib/math";

export const TRADE_BANDS = 24;
export const TRADE_LO = 40;
export const TRADE_HI = 16000;
/** The split's frequency for a 0..1 position. */
export const splitHz = (x: number): number => TRADE_LO * Math.pow(TRADE_HI / TRADE_LO, clamp(x, 0, 1));
const N = 1024;

const def: DspDef = {
  id: "trade",
  name: "Trade",
  params: [
    { id: "on", label: "Trade", min: 0, max: 1, def: 0, scale: "toggle", tip: "Swap the two sides by frequency." },
    { id: "split", label: "Split", min: 0, max: 1, def: 0.5, tip: "Where one side hands over to the other." },
    { id: "flip", label: "Flip", min: 0, max: 1, def: 0, scale: "toggle", tip: "Which side sits on top." },
    { id: "side", label: "Side", min: 0, max: 1, def: 0, scale: "int", tip: "Which side this lane is on." },
  ],
  meters: Array.from({ length: TRADE_BANDS }, (_, i) => `band${i}`),
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    // Two cascaded Butterworth stages each way, per channel.
    const lp = [new Svf(), new Svf(), new Svf(), new Svf()];
    const hp = [new Svf(), new Svf(), new Svf(), new Svf()];
    const all = [...lp, ...hp];
    const amount = new Ramp(0);
    const keepHigh = new Ramp(0);
    const split = new Ramp(0.5);
    let fresh = true;
    // picture only
    const ring = new Float32Array(N);
    let at = 0;
    const fft = new FFT(N);
    const win = hann(N);
    const re = new Float32Array(N);
    const im = new Float32Array(N);
    const bands = new Float32Array(TRADE_BANDS);
    let odd = false;
    return {
      process(b) {
        const on = b.p[0]! >= 0.5 ? 1 : 0;
        const high = (b.p[3]! >= 0.5) !== b.p[2]! >= 0.5 ? 1 : 0;
        if (fresh) {
          amount.jump(on);
          keepHigh.jump(high);
          split.jump(b.p[1]!);
          fresh = false;
        } else {
          amount.to(on, 0.03 * sampleRate);
          keepHigh.to(high, 0.03 * sampleRate);
          split.to(b.p[1]!, 0.02 * sampleRate);
        }
        const inL = b.in.L;
        const inR = b.in.R;
        for (let i = 0; i < b.n; i++) {
          ring[at] = 0.5 * (inL[i]! + inR[i]!);
          at = (at + 1) & (N - 1);
        }
        if (amount.value === 0 && amount.end === 0) {
          b.out.L.set(inL);
          b.out.R.set(inR);
          split.skip(b.n);
          keepHigh.skip(b.n);
          for (const f of all) f.reset();
          return;
        }
        for (let from = 0; from < b.n; from += 16) {
          const n = Math.min(16, b.n - from);
          const g = Svf.coef(sampleRate, splitHz(split.skip(n)));
          for (const f of all) f.setGK(g, Math.SQRT2);
          for (let i = from; i < from + n; i++) {
            const a = amount.next();
            const h = keepHigh.next();
            for (let c = 0; c < 2; c++) {
              const x = (c === 0 ? inL : inR)[i]!;
              lp[c]!.tick(x);
              lp[c + 2]!.tick(lp[c]!.low);
              hp[c]!.tick(x);
              hp[c + 2]!.tick(hp[c]!.high);
              const band = lp[c + 2]!.low * (1 - h) + hp[c + 2]!.high * h;
              (c === 0 ? b.out.L : b.out.R)[i] = x * (1 - a) + band * a;
            }
          }
        }
      },
      reset() {
        for (const f of all) f.reset();
        ring.fill(0);
        bands.fill(0);
        fresh = true;
      },
      meter(out) {
        odd = !odd;
        if (odd) {
          for (let i = 0; i < N; i++) {
            re[i] = ring[(at + i) & (N - 1)]! * win[i]!;
            im[i] = 0;
          }
          fft.transform(re, im);
          let k = 1;
          for (let j = 0; j < TRADE_BANDS; j++) {
            const hz = TRADE_LO * Math.pow(TRADE_HI / TRADE_LO, (j + 1) / TRADE_BANDS);
            const end = clamp(Math.round((hz * N) / sampleRate), k + 1, N / 2);
            let e = 0;
            for (let i = k; i < end; i++) e = Math.max(e, re[i]! * re[i]! + im[i]! * im[i]!);
            k = Math.min(end, N / 2 - 1);
            const db = 10 * Math.log10(e / ((N * N) / 16) + 1e-12);
            const v = clamp((db + 66) / 60, 0, 1);
            bands[j] = v > bands[j]! ? v : bands[j]! * 0.82 + v * 0.18;
          }
        }
        for (let j = 0; j < TRADE_BANDS; j++) out[j] = bands[j]!;
      },
    };
  },
};

export default def;
