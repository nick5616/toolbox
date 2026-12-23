/**
 * Séance: what the song was hiding. In every frequency band the loudest thing
 * of the last second is remembered; what stands near it is the song, and goes.
 * What is left far below it (tails, breaths, room) comes through, the sides are
 * opened up, and it is lifted and given a long soft room to be heard in. Lights
 * up, nothing happens at all; lights down, only the residue.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { Fdn } from "../lib/fdn";
import { FFT } from "../lib/fft";
import { copy, smooth } from "../deep-lib";

const N = 2048;
const HOP = 512;
const BINS = N / 2 + 1;
/** Meters: lights (0..1), residue level, four bands of it, answering. */
export const SEANCE_METERS = 7;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const fft = new FFT(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const inL = new Float32Array(N);
  const inR = new Float32Array(N);
  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  const peak = new Float32Array(BINS);
  const gain = new Float32Array(BINS);
  const mags = new Float32Array(BINS);
  const room = new Fdn(sr);
  room.set({ size: 1.4, decay: 4.5, brightness: 0.6, lowCut: 0.45 });
  const fall = Math.pow(10, -HOP / sr / 1.1); // 20 dB in 1.1 s
  let at = 0;
  let count = 0;
  let amount = 0;
  let power = 0;
  let lift = 1;
  let ask = 0;
  let level = 0;
  let engaged = false;
  const bands = new Float32Array(4);
  const ease = 1 - Math.exp(-1 / (0.06 * sr));

  function reset(): void {
    inL.fill(0);
    inR.fill(0);
    outL.fill(0);
    outR.fill(0);
    peak.fill(0);
    gain.fill(0);
    room.reset();
    at = count = 0;
    amount = power = ask = level = 0;
    lift = 1;
    engaged = false;
    bands.fill(0);
  }

  function frame(): void {
    for (let i = 0; i < N; i++) {
      const j = (at + i) % N;
      re[i] = inL[j]! * win[i]!;
      im[i] = inR[j]! * win[i]!;
    }
    fft.transform(re, im);
    let top = 1e-9;
    for (let k = 0; k < BINS; k++) {
      const j = (N - k) % N;
      const m = Math.sqrt(re[k]! * re[k]! + im[k]! * im[k]!) + Math.sqrt(re[j]! * re[j]! + im[j]! * im[j]!);
      mags[k] = m;
      peak[k] = Math.max(m, peak[k]! * fall);
      if (peak[k]! > top) top = peak[k]!;
    }
    bands.fill(0);
    for (let k = 0; k < BINS; k++) {
      const m = mags[k]!;
      // near what this band has been doing lately: that is the song
      let p = peak[k]!;
      for (let d = Math.max(0, k - 2); d <= Math.min(BINS - 1, k + 2); d++) p = Math.max(p, peak[d]!);
      const fallen = 1 - smooth(0.12, 0.45, m / (p + 1e-9));
      // loud against everything else is the song too
      const faint = 1 - smooth(0.03, 0.16, p / top);
      const keep = k < 4 ? 0 : Math.max(fallen, faint);
      const g = gain[k]!;
      gain[k] = g + (keep - g) * (keep > g ? 0.5 : 0.35);
      const x = gain[k]!;
      re[k] = re[k]! * x;
      im[k] = im[k]! * x;
      if (k > 0 && k < N / 2) {
        re[N - k] = re[N - k]! * x;
        im[N - k] = im[N - k]! * x;
      }
      const band = k < 12 ? 0 : k < 48 ? 1 : k < 192 ? 2 : 3;
      bands[band] = bands[band]! + (m * x) / 200;
    }
    fft.transform(re, im, true);
    for (let i = 0; i < N; i++) {
      const j = (at + i) % N;
      // Hann in, Hann out, four deep: they add to 1.5
      outL[j] = outL[j]! + (re[i]! * win[i]!) / 1.5;
      outR[j] = outR[j]! + (im[i]! * win[i]!) / 1.5;
    }
  }

  function process(b: DspBlock): void {
    const want = b.p[0]!;
    if (want <= 0 && amount < 1e-4) {
      if (engaged) reset();
      copy(b);
      return;
    }
    engaged = true;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const wetL = outL[at]!;
      const wetR = outR[at]!;
      outL[at] = 0;
      outR[at] = 0;
      inL[at] = l;
      inR[at] = r;
      at = (at + 1) % N;
      if (++count >= HOP) {
        count = 0;
        frame();
      }
      const mid = 0.5 * (wetL + wetR);
      const side = 0.5 * (wetL - wetR) * 1.9;
      // the residue is quiet: lift it, at most eightfold, towards a steady level
      power += (mid * mid + side * side - power) * 0.00006;
      const goal = Math.min(8, 0.07 / (Math.sqrt(power) + 1e-4));
      lift += (goal - lift) * 0.00008;
      const gl = (mid + side) * lift;
      const gr = (mid - side) * lift;
      room.tick(gl, gr);
      if (ask > 0) ask -= 1 / (sr * 4);
      const wash = 0.35 + Math.max(0, ask) * 0.9;
      const yl = Math.tanh(gl + room.left * wash);
      const yr = Math.tanh(gr + room.right * wash);
      amount += (want - amount) * ease;
      const dry = Math.cos((amount * Math.PI) / 2);
      const wet = Math.sin((amount * Math.PI) / 2);
      b.out.L[i] = l * dry + yl * wet;
      b.out.R[i] = r * dry + yr * wet;
      level += (Math.abs(yl * wet) - level) * 0.0015;
    }
  }

  return {
    process,
    reset,
    trigger(id) {
      if (id === "ask") ask = 1;
    },
    meter(out) {
      out[0] = 1 - amount;
      out[1] = level;
      for (let i = 0; i < 4; i++) out[2 + i] = bands[i]! * amount;
      out[6] = Math.max(0, ask);
    },
  };
}

const def: DspDef = {
  id: "seance",
  name: "Séance",
  params: [{ id: "dim", label: "Lights down", min: 0, max: 1, def: 0, tip: "Takes away what is loud and lifts what was under it." }],
  triggers: [{ id: "ask", label: "Who's there?", tip: "The room holds on to what it hears for a while." }],
  meters: ["lights", "level", "b0", "b1", "b2", "b3", "ask"],
  tailSec: 5,
  fair: false,
  create,
};
export default def;
