/**
 * No Far Side: a shaft with no bottom. A very large reverb that feeds itself:
 * what comes back is delayed by one pass, shifted a little lower, and poured in
 * again. Falling makes each pass drop further and come back stronger. Under it
 * a drone on the chord's root grows the further down you have been.
 *
 * It cannot run away: the returning sound is held under a ceiling and rounded
 * off before it goes back in. Once woken it is never quite silent: the drone
 * keeps a floor.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { Fdn } from "../lib/fdn";
import { Svf } from "../lib/filters";
import { flush, mulberry32 } from "../lib/math";
import { PhaseVocoder } from "../lib/pitch";
import { Bands, softClip } from "../geode/bands";
import { Leveller } from "../thing/level";

/** Meters: rms, low, mid, high, deep (0..1), fallen (shaft lengths, never goes back), speed, breath (0..1), wake, pass seconds, cents, drone. */
export const SHAFT_METERS = 12;
/** The ceiling on what goes round again (RMS). */
const CEILING = 0.11;

/** How long one trip down and back takes, for the picture and the sound alike. */
export function passSeconds(far: number): number {
  return 0.35 + 1.9 * far * far;
}

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const bands = new Bands(sr);
  const level = new Leveller(sr, 0.8, 0.2, 3);
  const fdn = new Fdn(sr);
  const lineL = new DelayLine(Math.ceil(sr * 2.5) + 8);
  const lineR = new DelayLine(Math.ceil(sr * 2.5) + 8);
  const size = sr < 30000 ? 1024 : 2048;
  const downL = new PhaseVocoder(size);
  const downR = new PhaseVocoder(size);
  const hpL = new Svf().set(sr, 85, 0.6);
  const hpR = new Svf().set(sr, 85, 0.6);
  const lpL = new Svf();
  const lpR = new Svf();
  const rush = new Svf();
  const inL = new Float32Array(128);
  const inR = new Float32Array(128);
  const retL = new Float32Array(128);
  const retR = new Float32Array(128);
  const dryL = new Float32Array(128);
  const dryR = new Float32Array(128);
  const phase = new Float64Array(5);
  let rand = mulberry32(seed * 13 + 5);
  let pass = 0;
  let speed = 0;
  let falling = false;
  let woken = false;
  let deep = 0;
  let fallen = 0;
  let breathAt = 0;
  let breath = 0;
  let loopRms = 0;
  let hold = 1; // the governor's gain
  let dryEnv = 0;
  let wake = 0;
  let rootHz = 55;
  let droneGain = 0;
  let cents = 0;

  function reset(): void {
    for (const x of [bands, level, fdn, lineL, lineR, downL, downR, hpL, hpR, lpL, lpR, rush]) x.reset();
    retL.fill(0);
    retR.fill(0);
    phase.fill(0);
    rand = mulberry32(seed * 13 + 5);
    pass = speed = deep = fallen = breathAt = breath = loopRms = dryEnv = wake = droneGain = cents = 0;
    hold = 1;
    rootHz = 55;
    falling = woken = false;
  }

  function process(b: DspBlock): void {
    const n = b.n;
    const p = b.p;
    const dt = n / sr;
    const far = p[0]!;
    const sink = p[1]!;
    const memory = p[2]!;
    const dread = p[3]!;
    const light = p[4]!;
    const mix = p[5]!;
    const frozen = p[6]! > 0.5;

    // falling gathers speed, and lets go of it slowly
    speed += ((falling ? 1 : 0) - speed) * (1 - Math.exp(-dt / (falling ? 1.6 : 3.5)));
    const want = passSeconds(far) * sr * (1 - 0.25 * speed);
    if (pass === 0) pass = want;
    cents = sink * (1 + 2.2 * speed);
    const ratio = 2 ** (-cents / 1200);
    downL.ratio = ratio;
    downR.ratio = ratio;
    const top = 900 * 11 ** light;
    lpL.set(sr, top, 0.55);
    lpR.set(sr, top, 0.55);
    fdn.set({ size: 1.3 + far * 0.7, decay: 2.5 + memory * 9 + far * 3, brightness: 0.12 + light * 0.5, lowCut: 0.35, freeze: frozen });
    const back = Math.min(0.96, 0.25 + memory * 0.66 + speed * 0.12);

    // the root of whatever harmony there is, down where it is felt
    let low = 128;
    for (const note of b.chord) low = Math.min(low, note);
    const note = low < 128 ? 33 + ((((low - 33) % 12) + 12) % 12) : 38;
    rootHz += (440 * 2 ** ((note - 69) / 12) - rootHz) * (1 - Math.exp(-dt / 1.5));

    breathAt += dt * (0.085 + 0.05 * deep + 0.09 * speed);
    breath = 0.5 - 0.5 * Math.cos(breathAt * Math.PI * 2);

    let dSum = 0;
    for (let i = 0; i < n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      dryL[i] = l;
      dryR[i] = r;
      dSum += l * l + r * r;
      bands.push((l + r) * 0.5);
      // one pass later, what came out comes back
      pass += (want - pass) * 0.00006;
      inL[i] = lineL.linear(pass);
      inR[i] = lineR.linear(pass);
      // the two walls trade places on the way
      fdn.tick(l * 0.5 + retL[i]!, r * 0.5 + retR[i]!);
      const wl = fdn.left;
      const wr = fdn.right;
      lineL.write(flush(wr));
      lineR.write(flush(wl));
      b.out.L[i] = l * (1 - 0.6 * mix) + wl * mix;
      b.out.R[i] = r * (1 - 0.6 * mix) + wr * mix;
    }
    dryEnv = dSum / (2 * n) + (dryEnv - dSum / (2 * n)) * Math.exp(-dt / 0.4);

    // sink the returning block, then hold it under the ceiling
    for (let i = 0; i < n; i++) {
      retL[i] = downL.tick(inL[i]!);
      retR[i] = downR.tick(inR[i]!);
    }
    let sum = 0;
    for (let i = 0; i < n; i++) {
      hpL.tick(retL[i]!);
      lpL.tick(hpL.high);
      hpR.tick(retR[i]!);
      lpR.tick(hpR.high);
      const l = lpL.low * back;
      const r = lpR.low * back;
      retL[i] = l;
      retR[i] = r;
      sum += l * l + r * r;
    }
    const rms = Math.sqrt(sum / (2 * n));
    loopRms = Math.max(rms, loopRms * Math.exp(-dt / 0.5));
    const g = loopRms > CEILING ? CEILING / loopRms : 1;
    for (let i = 0; i < n; i++) {
      const k = hold + (g - hold) * ((i + 1) / n);
      retL[i] = softClip(retL[i]! * k * 2) * 0.5;
      retR[i] = softClip(retR[i]! * k * 2) * 0.5;
    }
    hold = g;
    level.run(dryL, dryR, b.out.L, b.out.R, n);

    if (dryEnv > 1e-5 || falling) woken = true;
    // how far down: listening takes you there, falling takes you fast
    const loud = Math.min(1, Math.sqrt(dryEnv) * 5);
    deep += dt * (falling ? 0.07 : loud * 0.012) - dt * (falling ? 0 : 0.006 * (1 - loud) * Math.max(0, deep - 0.25));
    deep = Math.max(0, Math.min(1, deep));
    fallen += dt * (0.025 + speed * 0.5) * (woken ? 1 : 0.4);
    wake += (Math.min(1, dread * (0.25 + deep * 0.9) + speed * 0.3) - wake) * (1 - Math.exp(-dt / 2));

    // what is down there
    const wantDrone = woken ? dread * (0.035 + 0.1 * deep) * (0.7 + 0.3 * breath) : 0;
    const from = droneGain;
    droneGain += (wantDrone - droneGain) * (1 - Math.exp(-dt / 0.7));
    rush.set(sr, 240 + 900 * speed, 1.1);
    const step = (i: number, hz: number) => {
      let ph = phase[i]! + (hz / sr) * Math.PI * 2;
      if (ph > Math.PI * 2) ph -= Math.PI * 2;
      phase[i] = ph;
      return ph;
    };
    for (let i = 0; i < n; i++) {
      const g2 = from + (droneGain - from) * ((i + 1) / n);
      const a = Math.sin(step(0, rootHz));
      const c = Math.sin(step(1, rootHz * 1.0061));
      const fifth = Math.sin(step(2, rootHz * 1.4983));
      const octave = Math.sin(step(3, rootHz * 2.0113));
      // a semitone that should not be there, only when it is deep
      const wrong = Math.sin(step(4, rootHz * 2.119));
      const grow = Math.max(0, deep - 0.4) * dread;
      rush.tick(rand() * 2 - 1);
      const air = rush.band * speed * 0.05;
      const dl = g2 * (a + 0.45 * fifth * breath + 0.3 * octave + 0.5 * wrong * grow) + air;
      const dr = g2 * (c + 0.45 * fifth * (1 - breath) + 0.3 * octave + 0.5 * wrong * grow) + air;
      b.out.L[i] = softClip(b.out.L[i]! + dl);
      b.out.R[i] = softClip(b.out.R[i]! + dr);
    }
  }

  return {
    process,
    trigger(id, value) {
      if (id === "fall") falling = value > 0.5;
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      out[4] = deep;
      out[5] = fallen;
      out[6] = speed;
      out[7] = breath;
      out[8] = wake;
      out[9] = pass / sr;
      out[10] = cents;
      out[11] = droneGain;
    },
  };
}

const unit = (id: string, label: string, def: number, tip: string) => ({ id, label, min: 0, max: 1, def, tip });

const def: DspDef = {
  id: "no-far-side",
  name: "No Far Side",
  params: [
    unit("far", "Depth", 0.55, "How big the shaft is, and how long one echo takes to come back"),
    { id: "sink", label: "Sinking", min: 0, max: 200, def: 40, unit: "cents", tip: "How much lower every pass comes back" },
    unit("memory", "Memory", 0.6, "How much of each pass returns"),
    unit("dread", "Dread", 0.4, "A drone on the chord's root that grows the longer you go down"),
    unit("light", "Light", 0.45, "How much top survives in the echoes"),
    unit("mix", "Distance", 0.55, "How much of the shaft you hear over the sound itself"),
    { id: "hold", label: "Hold this moment", min: 0, max: 1, def: 0, scale: "toggle", tip: "The reverb stops taking anything in and keeps what it has" },
  ],
  triggers: [{ id: "fall", label: "Fall", tip: "Held: each pass drops further and returns stronger" }],
  meters: ["rms", "low", "mid", "high", "deep", "fallen", "speed", "breath", "wake", "pass", "cents", "drone"],
  tailSec: 12,
  create,
};

export default def;
