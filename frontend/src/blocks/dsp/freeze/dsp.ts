/**
 * Freeze: a spectral hold. When `hold` goes on, the last instant of sound is
 * taken apart into its frequencies and played on for as long as it is held,
 * as a pad that can be pitched (`note`) like an instrument. Phases are locked
 * around each spectral peak and advanced at the peak's measured frequency, so
 * a held tone stays a tone and nothing flutters. Seeded: the faint noise that
 * keeps it breathing repeats exactly.
 */
import type { DspDef } from "../../live-audio/types";
import { FFT } from "../lib/fft";
import { Ramp, clamp, hann, mulberry32, softClip } from "../lib/math";

const N = 4096;
const HOP = 1024;
const HALF = N / 2;
export const FREEZE_BANDS = 32;
const TAU = Math.PI * 2;
const wrap = (p: number) => p - TAU * Math.round(p / TAU);

interface Voice {
  mag: Float32Array;
  phase: Float64Array;
  omega: Float32Array;
  peak: Int32Array;
  acc: Float64Array;
}

const voice = (): Voice => ({ mag: new Float32Array(HALF + 1), phase: new Float64Array(HALF + 1), omega: new Float32Array(HALF + 1), peak: new Int32Array(HALF + 1), acc: new Float64Array(HALF + 1) });

const def: DspDef = {
  id: "freeze",
  name: "Freeze",
  params: [
    { id: "hold", label: "Hold", min: 0, max: 1, def: 0, scale: "toggle", tip: "Keep the sound of this instant ringing." },
    { id: "note", label: "Note", min: -12, max: 12, def: 0, scale: "int", tip: "Play the held sound higher or lower." },
    { id: "level", label: "Level", min: 0, max: 1, def: 0.75, tip: "How loud the held sound is." },
    { id: "over", label: "Over", min: 0, max: 1, def: 0.3, tip: "How far the held sound pushes the music aside." },
  ],
  meters: [...Array.from({ length: FREEZE_BANDS }, (_, i) => `band${i}`), "held"],
  tailSec: 1,
  fair: false,
  create({ sampleRate, seed }) {
    const ring = [new Float32Array(N * 2), new Float32Array(N * 2)];
    const MASK = N * 2 - 1;
    let w = 0;
    let written = 0;
    const fft = new FFT(N);
    const win = hann(N);
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const voices = [voice(), voice()];
    const out = [new Float32Array(N), new Float32Array(N)];
    let read = 0;
    let rnd = mulberry32(seed);
    let pending = false;
    let held = false;
    let ready = false;
    let note = 0;
    const gain = new Ramp(0);
    const level = new Ramp(0.75);
    const over = new Ramp(0.3);
    const picture = new Float32Array(FREEZE_BANDS);
    let fresh = true;

    /** Two analysis frames a hop apart, both channels in one transform each. */
    const capture = () => {
      for (let frame = 0; frame < 2; frame++) {
        const end = w - (frame === 0 ? HOP : 0);
        for (let i = 0; i < N; i++) {
          const j = (end - N + i + N * 4) & MASK;
          re[i] = ring[0]![j]! * win[i]!;
          im[i] = ring[1]![j]! * win[i]!;
        }
        fft.transform(re, im);
        for (let k = 0; k <= HALF; k++) {
          const m = (N - k) % N;
          for (let c = 0; c < 2; c++) {
            const xr = c === 0 ? (re[k]! + re[m]!) / 2 : (im[k]! + im[m]!) / 2;
            const xi = c === 0 ? (im[k]! - im[m]!) / 2 : (re[m]! - re[k]!) / 2;
            const v = voices[c]!;
            const p = Math.atan2(xi, xr);
            if (frame === 0) v.phase[k] = p;
            else {
              const expected = (TAU * k * HOP) / N;
              v.omega[k] = (expected + wrap(p - v.phase[k]! - expected)) / HOP;
              v.phase[k] = p;
              v.mag[k] = Math.hypot(xr, xi);
            }
          }
        }
      }
      for (const v of voices) {
        // Each bin belongs to the nearest peak; the valley between two is the border.
        let last = -1;
        let from = 0;
        for (let k = 0; k <= HALF; k++) {
          const top = k > 0 && k < HALF && v.mag[k]! >= v.mag[k - 1]! && v.mag[k]! > v.mag[k + 1]!;
          if (!top) continue;
          let border = from;
          if (last >= 0) {
            border = last;
            for (let j = last; j <= k; j++) if (v.mag[j]! < v.mag[border]!) border = j;
            v.peak.fill(last, from, border);
            from = border;
          }
          last = k;
        }
        v.peak.fill(Math.max(0, last), from, HALF + 1);
        v.acc.set(v.phase);
      }
      let lo = 1;
      let top = 1e-9;
      for (let j = 0; j < FREEZE_BANDS; j++) {
        const hz = 60 * Math.pow(12000 / 60, (j + 1) / FREEZE_BANDS);
        const hi = clamp(Math.round((hz * N) / sampleRate), lo + 1, HALF);
        let e = 0;
        for (let k = lo; k < hi; k++) e = Math.max(e, voices[0]!.mag[k]!, voices[1]!.mag[k]!);
        picture[j] = e;
        top = Math.max(top, e);
        lo = hi;
      }
      for (let j = 0; j < FREEZE_BANDS; j++) picture[j] = clamp(1 + Math.log10(picture[j]! / top + 1e-6) / 2.4, 0, 1);
      out[0]!.fill(0);
      out[1]!.fill(0);
      read = 0;
      // Fill the overlap so the pad is at full strength from its first sample.
      for (let i = 0; i < 3; i++) {
        synth();
        shift();
      }
    };

    /** Adds one more frame into the overlap buffer. */
    const synth = () => {
      re.fill(0);
      im.fill(0);
      const ratio = Math.pow(2, note / 12);
      for (let c = 0; c < 2; c++) {
        const v = voices[c]!;
        for (let k = 1; k < HALF; k++) {
          const src = k / ratio;
          const s = Math.floor(src);
          if (s >= HALF) break;
          const f = src - s;
          const m = v.mag[s]! * (1 - f) + v.mag[s + 1]! * f;
          if (m < 1e-7) continue;
          const near = Math.min(HALF, Math.round(src));
          const p = v.peak[near]!;
          const jitter = near === p || v.mag[near]! > v.mag[p]! * 0.1 ? 0 : (rnd() - 0.5) * 1.2;
          const phi = v.acc[p]! * ratio + (v.phase[near]! - v.phase[p]!) + jitter;
          const xr = m * Math.cos(phi);
          const xi = m * Math.sin(phi);
          const n = N - k;
          if (c === 0) {
            re[k]! += xr;
            im[k]! += xi;
            re[n]! += xr;
            im[n]! -= xi;
          } else {
            re[k]! -= xi;
            im[k]! += xr;
            re[n]! += xi;
            im[n]! += xr;
          }
        }
        for (let k = 0; k <= HALF; k++) if (v.peak[k] === k) v.acc[k] = wrap(v.acc[k]! + v.omega[k]! * HOP);
      }
      fft.transform(re, im, true);
      for (let i = 0; i < N; i++) {
        out[0]![i]! += (re[i]! * win[i]!) / 1.5;
        out[1]![i]! += (im[i]! * win[i]!) / 1.5;
      }
    };
    const shift = () => {
      for (const o of out) {
        o.copyWithin(0, HOP);
        o.fill(0, N - HOP);
      }
    };

    return {
      process(b) {
        const hold = b.p[0]! >= 0.5;
        const next = Math.round(b.p[1]!);
        if (fresh) {
          level.jump(b.p[2]!);
          over.jump(b.p[3]!);
          fresh = false;
        } else {
          level.to(b.p[2]!, 0.03 * sampleRate);
          over.to(b.p[3]!, 0.05 * sampleRate);
        }
        note = next;
        if (hold && !held) pending = true;
        if (!hold) pending = false;
        held = hold;
        if (pending && written >= N + HOP) {
          capture();
          pending = false;
          ready = true;
          gain.jump(0);
        }
        gain.to(hold && ready ? 1 : 0, (hold ? 0.02 : 0.35) * sampleRate);
        const inL = b.in.L;
        const inR = b.in.R;
        for (let i = 0; i < b.n; i++) {
          const l = inL[i]!;
          const r = inR[i]!;
          ring[0]![w] = l;
          ring[1]![w] = r;
          w = (w + 1) & MASK;
          written++;
          const g = gain.next();
          const v = level.next();
          const o = over.next();
          if (g === 0) {
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          const a = Math.sin((g * Math.PI) / 2) * v;
          const dry = 1 - g * o;
          b.out.L[i] = l * dry + softClip(out[0]![read]! * a, 0.9);
          b.out.R[i] = r * dry + softClip(out[1]![read]! * a, 0.9);
          if (++read === HOP) {
            shift();
            synth();
            read = 0;
          }
        }
        if (gain.value === 0 && !hold) ready = false;
      },
      reset() {
        for (const r of ring) r.fill(0);
        w = written = read = 0;
        pending = held = ready = false;
        gain.jump(0);
        rnd = mulberry32(seed);
        picture.fill(0);
        fresh = true;
      },
      meter(m) {
        for (let j = 0; j < FREEZE_BANDS; j++) m[j] = ready ? picture[j]! : 0;
        m[FREEZE_BANDS] = gain.value;
      },
    };
  },
};

export default def;
