/**
 * Couples Therapy: two parts on a couch. Ten bands of each are listened to, and
 * a band is ducked only while both are loud in it, in the one that needs it
 * less (the one for which that band is a smaller share of its own voice). The
 * talking stick tips who gives way. Taking turns gives each a bar.
 *
 * It stands on every channel (one hand turns them all); only the two seated
 * copies do anything, and each hears the other through its aux.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { Svf } from "../lib/filters";
import { copy, smooth } from "../deep-lib";

export const BANDS = [70, 130, 220, 360, 600, 1000, 1700, 2800, 4600, 8000];
const N = BANDS.length;
const Q = 1.6;
export const MAX_CUT = 14;
/** Meters: role (0 none, 1 first seat, 2 second), fight 0..1, my turn, then 10 levels and 10 cuts (dB). */
export const COUPLES_METERS = 3 + N * 2;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  // the same band filter twice: listening at half rate, cutting at full
  const k1 = 1 / Q;
  const coef = (rate: number) => {
    const c = new Float64Array(N * 3);
    BANDS.forEach((f, i) => {
      const g = Svf.coef(rate, f);
      const a1 = 1 / (1 + g * (g + k1));
      c.set([a1, g * a1, g * g * a1], i * 3);
    });
    return c;
  };
  const hear = coef(sr / 2);
  const cut = coef(sr);
  /** Integrator states: two per band, for mine, theirs, left, right. */
  const z = Array.from({ length: 4 }, () => new Float64Array(N * 2));
  const env = new Float64Array(N);
  const env2 = new Float64Array(N);
  const target = new Float64Array(N).fill(1);
  const gain = new Float64Array(N).fill(1);
  const up = 1 - Math.exp(-1 / (0.008 * sr));
  const down = 1 - Math.exp(-1 / (0.05 * sr));
  const att = 1 - Math.exp(-2 / (0.006 * sr));
  const rel = 1 - Math.exp(-2 / (0.045 * sr));
  let held = 0;
  let held2 = 0;
  let turnGain = 1;
  let count = 0;
  let role = 0;
  let fightNow = 0;
  let mine = true;
  let engaged = false;

  function reset(): void {
    for (const s of z) s.fill(0);
    held = held2 = 0;
    env.fill(0);
    env2.fill(0);
    target.fill(1);
    gain.fill(1);
    turnGain = 1;
    count = role = 0;
    fightNow = 0;
    mine = true;
    engaged = false;
  }

  /** One tick of a state-variable filter's band output. */
  function band(s: Float64Array, c: Float64Array, k: number, x: number): number {
    const s1 = s[k * 2]!;
    const s2 = s[k * 2 + 1]!;
    const v3 = x - s2;
    const v1 = c[k * 3]! * s1 + c[k * 3 + 1]! * v3;
    const v2 = s2 + c[k * 3 + 1]! * s1 + c[k * 3 + 2]! * v3;
    s[k * 2] = 2 * v1 - s1 + 1e-20 - 1e-20;
    s[k * 2 + 1] = 2 * v2 - s2 + 1e-20 - 1e-20;
    return v1;
  }

  function decide(room: number, stick: number): void {
    let mineAll = 1e-9;
    let theirs = 1e-9;
    for (let k = 0; k < N; k++) {
      mineAll += env[k]!;
      theirs += env2[k]!;
    }
    const lean = role === 1 ? stick : -stick;
    let sum = 0;
    let weight = 0;
    for (let k = 0; k < N; k++) {
      const e = env[k]!;
      const f = env2[k]!;
      const lo = Math.min(e, f);
      const hi = Math.max(e, f);
      // both really there, and close enough to cover one another
      const fight = hi > 0 ? smooth(0.12, 0.55, lo / hi) * smooth(0.003, 0.015, lo) : 0;
      const claim = e / mineAll + 1e-4;
      const claim2 = f / theirs + 1e-4;
      const give = 1 / (1 + Math.exp(-(2.5 * Math.log(claim2 / claim) + 6 * lean)));
      const db = room * MAX_CUT * fight * give;
      target[k] = Math.pow(10, -db / 20);
      sum += fight * lo;
      weight += lo;
    }
    fightNow = weight > 1e-4 ? sum / weight : 0;
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const a = p[0]!;
    const bb = p[1]!;
    const room = p[2]!;
    const stick = p[3]!;
    const turns = p[4]! >= 0.5;
    const lane = p[5]!;
    role = a === bb ? 0 : lane === a ? 1 : lane === bb ? 2 : 0;
    const partner = b.aux[role === 1 ? bb : a];
    if (!role || !partner || (room <= 0 && !turns)) {
      if (engaged) reset();
      copy(b);
      return;
    }
    engaged = true;
    const perSample = b.playing ? b.bpm / 60 / sr : 0;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const m = 0.5 * (l + r);
      const o = 0.5 * (partner.L[i]! + partner.R[i]!);
      if (count & 1) {
        const x = 0.5 * (m + held);
        const y = 0.5 * (o + held2);
        for (let k = 0; k < N; k++) {
          const v = Math.abs(band(z[0]!, hear, k, x)) * k1;
          const w = Math.abs(band(z[1]!, hear, k, y)) * k1;
          env[k] = env[k]! + (v - env[k]!) * (v > env[k]! ? att : rel);
          env2[k] = env2[k]! + (w - env2[k]!) * (w > env2[k]! ? att : rel);
        }
      }
      held = m;
      held2 = o;
      if ((count++ & 63) === 0) decide(room, stick);
      mine = !turns || (Math.floor((b.beat + i * perSample) / 4 + 1e-6) & 1) === role - 1;
      turnGain += ((mine ? 1 : 0.06) - turnGain) * up;
      let yl = l;
      let yr = r;
      for (let k = 0; k < N; k++) {
        const t = target[k]!;
        const g = gain[k]! + (t - gain[k]!) * (t < gain[k]! ? up : down);
        gain[k] = g;
        const a = k1 * (g - 1);
        yl += a * band(z[2]!, cut, k, yl);
        yr += a * band(z[3]!, cut, k, yr);
      }
      b.out.L[i] = yl * turnGain;
      b.out.R[i] = yr * turnGain;
    }
  }

  return {
    process,
    reset,
    meter(out) {
      out[0] = role;
      out[1] = role ? fightNow : 0;
      out[2] = mine ? 1 : 0;
      for (let k = 0; k < N; k++) {
        out[3 + k] = role ? env[k]! : 0;
        out[3 + N + k] = role ? -20 * Math.log10(gain[k]!) : 0;
      }
    },
  };
}

const def: DspDef = {
  id: "couples",
  name: "Couples Therapy",
  params: [
    { id: "a", label: "First seat", min: -1, max: 7, def: -1, scale: "int", tip: "Who sits on the left." },
    { id: "b", label: "Second seat", min: -1, max: 7, def: -1, scale: "int", tip: "Who sits on the right." },
    { id: "room", label: "Make room", min: 0, max: 1, def: 0, tip: "How far each gets out of the other's way, only where they fight." },
    { id: "stick", label: "Talking stick", min: -1, max: 1, def: 0, tip: "Whoever holds it gives way less." },
    { id: "turns", label: "Take turns", min: 0, max: 1, def: 0, scale: "toggle", tip: "A bar each." },
    { id: "lane", label: "Channel", min: 0, max: 7, def: 0, scale: "int" },
  ],
  meters: Array.from({ length: COUPLES_METERS }, (_, i) => `m${i}`),
  tailSec: 0.3,
  fair: false,
  create,
};
export default def;
