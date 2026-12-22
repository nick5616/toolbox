import { describe, expect, it } from "vitest";
import { DelayLine, FFT, Fdn, GrainShifter, Limiter, LR4, PhaseVocoder, Ramp, ResonatorBank, Svf, Biquad, hann, mulberry32, softClip } from ".";

const SR = 48000;
const sine = (f: number, n: number, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / SR));
const rms = (x: ArrayLike<number>, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / (to - from));
};

/** The strongest frequency in the last 16384 samples. */
function pitchOf(x: Float32Array): number {
  const n = 16384;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const w = hann(n);
  for (let i = 0; i < n; i++) re[i] = x[x.length - n + i]! * w[i]!;
  new FFT(n).transform(re, im);
  let best = 1;
  const mag = (k: number) => Math.hypot(re[k]!, im[k]!);
  for (let k = 2; k < n / 2; k++) if (mag(k) > mag(best)) best = k;
  const [a, b, c] = [Math.log(mag(best - 1)), Math.log(mag(best)), Math.log(mag(best + 1))];
  return ((best + (0.5 * (a - c)) / (a - 2 * b + c)) * SR) / n;
}

describe("dsp/lib", () => {
  it("FFT round trip", () => {
    const rnd = mulberry32(1);
    const re = Float64Array.from({ length: 512 }, () => rnd() - 0.5);
    const im = new Float64Array(512);
    const was = re.slice();
    const f = new FFT(512);
    f.transform(re, im);
    f.transform(re, im, true);
    for (let i = 0; i < 512; i++) expect(re[i]).toBeCloseTo(was[i]!, 9);
  });

  it("mulberry32 repeats and stays in range", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v >= 0 && v < 1).toBe(true);
    }
  });

  it("phase vocoder at ratio 1 gives the input back", () => {
    const v = new PhaseVocoder();
    const x = sine(440, SR);
    let worst = 0;
    for (let i = 0; i < x.length; i++) {
      const y = v.tick(x[i]!);
      if (i > v.latency * 2) worst = Math.max(worst, Math.abs(y - x[i - v.latency]!));
    }
    expect(worst).toBeLessThan(1e-3);
  });

  it("both shifters move pitch and keep level", () => {
    for (const [make, tol] of [
      [() => new PhaseVocoder(), 3],
      [() => new GrainShifter(SR), 25],
    ] as const) {
      for (const ratio of [1.5, 0.5]) {
        const s = make();
        s.ratio = ratio;
        const y = Float32Array.from(sine(440, SR), (v) => s.tick(v));
        expect(Math.abs(pitchOf(y) - 440 * ratio)).toBeLessThan(tol);
        expect(rms(y, SR / 2)).toBeGreaterThan(0.2);
        expect(rms(y, SR / 2)).toBeLessThan(0.45);
      }
    }
  });

  it("limiter holds the ceiling and is bit-transparent below it", () => {
    const rnd = mulberry32(3);
    const loud = Float32Array.from({ length: 24000 }, (_, i) => (rnd() * 2 - 1) * (i > 8000 && i < 12000 ? 4 : 0.3));
    const out = new Float32Array(loud.length);
    const outR = new Float32Array(loud.length);
    const lim = new Limiter(SR);
    lim.process(loud, loud, out, outR, loud.length, 0.9);
    for (let i = 0; i < out.length; i++) expect(Math.abs(out[i]!)).toBeLessThanOrEqual(Math.fround(0.9));
    for (let i = lim.latency; i < 7900; i++) expect(out[i]).toBe(loud[i - lim.latency]);
  });

  it("LR4 halves add up flat", () => {
    for (const f of [100, 1000, 8000]) {
      const x = new LR4(SR, 1000);
      const x_ = sine(f, SR);
      const y = Float32Array.from(x_, (v) => {
        x.tick(v);
        return x.low + x.high;
      });
      expect(rms(y, SR / 2)).toBeCloseTo(rms(x_, SR / 2), 3);
    }
  });

  it("filters cut what they should", () => {
    const lp = new Biquad().set("lowpass", SR, 200);
    expect(rms(Float32Array.from(sine(4000, SR), (v) => lp.tick(v)), 1000)).toBeLessThan(0.01);
    const s = new Svf().set(SR, 4000);
    expect(rms(Float32Array.from(sine(100, SR), (v) => (s.tick(v), s.high)), 1000)).toBeLessThan(0.01);
  });

  it("delay reads between samples", () => {
    const d = new DelayLine(64);
    for (let i = 0; i < 40; i++) d.write(i);
    expect(d.at(1)).toBe(39);
    expect(d.linear(2.5)).toBeCloseTo(37.5);
    expect(d.hermite(3.25)).toBeCloseTo(36.75);
  });

  it("resonators ring at their note and die away", () => {
    const b = new ResonatorBank(SR, 4);
    b.count = 1;
    b.set(0, 500, 0.3);
    const y = Float32Array.from({ length: SR }, (_, i) => (b.tick(i === 0 ? 1 : 0), b.left));
    expect(Math.abs(pitchOf(y.subarray(0, 16384)) - 500)).toBeLessThan(3);
    expect(rms(y, SR - 4800) / rms(y, 0, 4800)).toBeLessThan(0.002);
  });

  it("the reverb core decays", () => {
    const f = new Fdn(SR);
    f.set({ size: 1, decay: 1, brightness: 0.5, lowCut: 0.2 });
    const y = Float32Array.from({ length: SR * 2 }, (_, i) => (f.tick(i < 100 ? 0.5 : 0, 0), f.left));
    expect(rms(y, 4800, 14400)).toBeGreaterThan(0.001);
    expect(rms(y, SR * 2 - 4800)).toBeLessThan(rms(y, 4800, 14400) * 0.02);
  });

  it("soft clip and ramps", () => {
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(10)).toBeLessThanOrEqual(1);
    expect(softClip(-10)).toBeGreaterThanOrEqual(-1);
    const r = new Ramp(0);
    r.to(1, 4);
    expect([r.next(), r.next(), r.next(), r.next(), r.next()]).toEqual([0.25, 0.5, 0.75, 1, 1]);
  });
});
