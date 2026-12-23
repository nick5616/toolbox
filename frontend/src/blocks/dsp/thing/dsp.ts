/**
 * The Thing in the Well: the sound goes down, six throats say it back.
 *
 *  weight   an octave under, plus a sub tone on the chord's root that breathes with the input
 *  growl    driven hard, chopped by vocal fry, through two moving mouth shapes
 *  gurgle   an octave under, through a wet resonance that bubbles
 *  whisper  an eight-band noise vocoder: the words survive, the voice doesn't
 *  shriek   an octave over, folded, screaming through a sweeping throat
 *  choir    three slow copies at a fourth below, an octave below and a minor third above
 *
 * Hunger is how much of the original it keeps for itself. A poke makes it
 * scream back the last thing it swallowed, held under a hard ceiling.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { Fdn } from "../lib/fdn";
import { OnePole, Svf } from "../lib/filters";
import { midiHz } from "../lib/math";
import { GrainShifter } from "../lib/pitch";
import { Bands, rng } from "../geode/bands";
import { Leveller } from "./level";

export const THROATS = ["weight", "growl", "gurgle", "whisper", "shriek", "choir"] as const;
/** Meters: rms, low, mid, high, the six throats, mouth, poke. */
export const THING_METERS = 12;

const TAU = Math.PI * 2;
/** How loud each throat sits when its knob is all the way up, against the dry sound. */
const SHARE = [1.25, 1.1, 1.15, 1.0, 0.8, 1.0];
const BANDS = 8;

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  let rand = rng(seed * 31 + 5);
  const nyq = sr * 0.45;
  const bands = new Bands(sr);
  const level = new Leveller(sr, 0.6);
  const well = new Fdn(sr);
  well.set({ size: 1.35, decay: 2.6, brightness: 0.22, lowCut: 0.45 });

  // weight
  const wShift = new GrainShifter(sr, 0.07);
  wShift.ratio = 0.5;
  const wLp = new OnePole().set(sr, 420);
  const wOut = new OnePole().set(sr, 190);
  let wPhase = 0;
  let wFreq = 55;
  // growl
  const gLp = new OnePole().set(sr, 1700);
  const f1 = new Svf();
  const f2 = new Svf();
  let fry = 0;
  let fryRate = 30;
  let fryDepth = 1;
  // gurgle
  const uShift = new GrainShifter(sr, 0.055);
  uShift.ratio = 0.53;
  const uLp = new Svf();
  let bubbleT = 0;
  let bubbleAmp = 0.2;
  let bubbleTo = 0.2;
  let cut = 600;
  let cutTo = 600;
  let plopPhase = 0;
  let plopF = 0;
  let plopEnv = 0;
  // whisper
  const ana = Array.from({ length: BANDS }, (_, i) => new Svf().set(sr, Math.min(nyq, 320 * (25 ** (i / (BANDS - 1)))), 5));
  const syn = Array.from({ length: BANDS }, (_, i) => new Svf().set(sr, Math.min(nyq, 340 * (25 ** (i / (BANDS - 1)))), 6));
  const env = new Float64Array(BANDS);
  const envUp = 1 - Math.exp(-1 / (sr * 0.004));
  const envDown = 1 - Math.exp(-1 / (sr * 0.03));
  let breath = 0;
  // shriek
  const sShift = new GrainShifter(sr, 0.028);
  const sPre = new Svf().set(sr, 1100, 0.8);
  const sOut = new Svf();
  const sHp = new OnePole().set(sr, 500);
  // choir
  const semis = [-5, -12.12, 3.08];
  const choir = semis.map((s) => {
    const g = new GrainShifter(sr, 0.09);
    g.ratio = 2 ** (s / 12);
    return g;
  });
  const lines = semis.map(() => new DelayLine(Math.ceil(sr * 0.12)));
  const aah = [new Svf().set(sr, 720, 1.4), new Svf().set(sr, 1180, 2)];
  const cLp = [new OnePole().set(sr, 2600), new OnePole().set(sr, 2600), new OnePole().set(sr, 2600)];
  let lfo = 0;
  // poke: it keeps the last half second, and screams it back
  const gulp = new Float32Array(Math.ceil(sr * 0.5));
  let gw = 0;
  let scream = -1;
  let screamPos = 0;
  let screamLevel = 0.3;
  const screamBp = new Svf();
  let boomPhase = 0;
  let poke = 0;
  let vib = 0;

  // each throat is brought to the size of what it was fed
  const own = new Float64Array(6);
  const norm = new Float64Array(6).fill(1);
  const gainNow = new Float64Array(6);
  const heard = new Float64Array(6);
  let dryEnv = 0;
  let mouth = 0;
  let mouthOut = 0;
  // the jaw follows the syllables and hits: now against the loudest of the last couple of seconds
  let now = 0;
  let loudest = 0;
  let dryGain = 1;
  let slow = 0;
  let meterN = 0;
  const wet = new Float64Array(2);
  const voice = new Float64Array(6);
  const sq = new Float64Array(6);
  let dryL = new Float32Array(128);
  let dryR = new Float32Array(128);

  function reset(): void {
    rand = rng(seed * 31 + 5);
    bands.reset();
    level.reset();
    well.reset();
    wShift.reset();
    uShift.reset();
    sShift.reset();
    choir.forEach((c) => c.reset());
    lines.forEach((l) => l.reset());
    for (const f of [f1, f2, uLp, sPre, sOut, screamBp, ...ana, ...syn, ...aah]) f.reset();
    for (const f of [wLp, wOut, gLp, sHp, ...cLp]) f.reset();
    env.fill(0);
    own.fill(0);
    norm.fill(1);
    gainNow.fill(0);
    heard.fill(0);
    gulp.fill(0);
    wPhase = fry = bubbleT = plopEnv = plopPhase = breath = lfo = boomPhase = vib = 0;
    gw = 0;
    scream = -1;
    poke = dryEnv = mouth = mouthOut = slow = now = loudest = 0;
    bubbleAmp = bubbleTo = 0.2;
    cut = cutTo = 600;
    dryGain = 1;
    wFreq = 55;
    fryRate = 30;
    fryDepth = 1;
    plopF = 0;
    meterN = 0;
    sq.fill(0);
  }

  function process(blk: DspBlock): void {
    const n = blk.n;
    if (dryL.length < n) {
      dryL = new Float32Array(n);
      dryR = new Float32Array(n);
    }
    const p = blk.p;
    const hunger = p[6]!;
    const wellAmt = p[7]!;
    const inL = blk.in.L;
    const inR = blk.in.R;
    const oL = blk.out.L;
    const oR = blk.out.R;
    const dt = n / sr;
    const smooth = 1 - Math.exp(-dt / 0.04);
    let total = 0;
    for (let k = 0; k < 6; k++) {
      total += p[k]!;
      gainNow[k] = gainNow[k]! + (p[k]! ** 1.3 * SHARE[k]! - gainNow[k]!) * smooth;
      const want = own[k]! > 1e-7 && dryEnv > 1e-6 ? Math.min(9, Math.max(0.15, Math.sqrt(dryEnv / own[k]!))) : norm[k]!;
      norm[k] = norm[k]! + (want - norm[k]!) * (1 - Math.exp(-dt / 0.25));
    }
    const wantDry = 1 - hunger * Math.min(1, total * 1.1);
    dryGain += (wantDry - dryGain) * smooth;
    slow += dt;
    // where the harmony's root sits, two octaves down
    if (blk.chord.length) {
      let m = blk.chord[0]!;
      while (m > 38) m -= 12;
      while (m < 26) m += 12;
      wFreq = midiHz(m);
    }
    // the mouth moves: slow wander plus what it's being fed
    const talk = Math.min(1, Math.sqrt(dryEnv) * 5);
    const w = 0.5 + 0.5 * Math.sin(slow * 2.3 + Math.sin(slow * 0.91) * 2);
    const u = 0.5 + 0.5 * Math.sin(slow * 3.7 + 1 + Math.sin(slow * 1.7) * 2.5);
    f1.set(sr, Math.min(nyq, 260 + 560 * (w * 0.6 + talk * 0.4) + poke * 300), 4.5);
    f2.set(sr, Math.min(nyq, 760 + 1500 * u), 6);
    sOut.set(sr, Math.min(nyq, 1300 + 2400 * u + poke * 900), 3);
    cutTo = Math.min(cutTo, nyq);
    cut += (cutTo - cut) * (1 - Math.exp(-dt / 0.012));
    uLp.set(sr, Math.min(nyq, cut), 5);
    screamBp.set(sr, Math.min(nyq, 1400 + 1900 * (scream >= 0 ? Math.min(1, scream / (sr * 0.45)) : 0)), 1.6);

    const meanDecay = Math.exp(-dt / 0.3);
    let dSum = 0;
    sq.fill(0);
    // a throat that is turned right down costs nothing
    const on = [0, 1, 2, 3, 4, 5].map((k) => gainNow[k]! > 2e-4 || p[k]! > 0);
    for (let i = 0; i < n; i++) {
      const l = inL[i]!;
      const r = inR[i]!;
      dryL[i] = l;
      dryR[i] = r;
      const m = (l + r) * 0.5;
      bands.push(m);
      dSum += m * m;
      gulp[gw] = m;
      gw = gw + 1 === gulp.length ? 0 : gw + 1;

      voice.fill(0);
      let spread = 0;
      // weight
      if (on[0]) {
        const low = wShift.tick(wLp.tick(m));
        wPhase += (TAU * wFreq) / sr;
        if (wPhase > TAU) wPhase -= TAU;
        const sub = wOut.tick(Math.tanh(low * 3 + Math.sin(wPhase) * Math.min(0.9, talk * 1.2)));
        voice[0] = sub * 0.5 + low * 0.7;
      }

      // growl
      if (on[1]) {
        fry += fryRate / sr;
        if (fry >= 1) {
          fry -= 1;
          fryRate = 22 + rand() * 22 + poke * 25;
          fryDepth = 0.55 + rand() * 0.45;
        }
        const chop = fry < 0.45 ? 1 : 1 - fryDepth * Math.min(1, (fry - 0.45) * 2.4);
        const drive = (Math.tanh(gLp.tick(m) * 9 + 0.35) - 0.336) * chop;
        f1.tick(drive);
        f2.tick(drive);
        voice[1] = f1.band * 0.9 + f2.band * 0.55 + drive * 0.07;
      }

      // gurgle
      if (on[2]) {
        bubbleT -= 1;
        if (bubbleT <= 0) {
          bubbleT = sr * (0.028 + rand() * 0.09);
          bubbleTo = rand() > 0.42 ? 1 : 0.1 + rand() * 0.2;
          cutTo = 220 + 1500 * rand() * rand();
          if (rand() > 0.55) {
            plopF = 110 + rand() * 380;
            plopEnv = 0.6 + rand() * 0.4;
          }
        }
        bubbleAmp += (bubbleTo - bubbleAmp) * (1 - Math.exp(-1 / (sr * 0.008)));
        uLp.tick(uShift.tick(m));
        plopF *= 1 + 9 / sr;
        plopPhase += (TAU * plopF) / sr;
        if (plopPhase > TAU) plopPhase -= TAU;
        plopEnv *= 1 - 1 / (sr * 0.022);
        voice[2] = uLp.low * bubbleAmp + Math.sin(plopPhase) * plopEnv * Math.min(0.4, talk * 0.5);
      }

      // whisper
      if (on[3]) {
        const nz = rand() * 2 - 1;
        let hiss = 0;
        for (let k = 0; k < BANDS; k++) {
          const a = ana[k]!;
          a.tick(m);
          const v = Math.abs(a.band);
          const e = env[k]!;
          env[k] = e + (v - e) * (v > e ? envUp : envDown);
          const s = syn[k]!;
          s.tick(nz);
          hiss += s.band * env[k]! * (0.55 + k * 0.13);
        }
        breath += 4.3 / sr;
        if (breath > 1) breath -= 1;
        voice[3] = hiss * (0.82 + 0.18 * Math.sin(breath * TAU));
      }

      // shriek
      if (on[4]) {
        sPre.tick(m);
        vib += 7.3 / sr;
        if (vib > 1) vib -= 1;
        sShift.ratio = 2 * (1 + 0.03 * Math.sin(vib * TAU)) + poke * 0.35;
        const up = sShift.tick(Math.abs(sPre.band) * 1.6 - Math.abs(sPre.low) * 0.3);
        const fold = Math.sin(Math.max(-3, Math.min(3, up * 7)));
        sOut.tick(fold * Math.min(1, talk * 1.5));
        voice[4] = sHp.tick(sOut.band) * -1 + sOut.band;
      }

      // choir
      if (on[5]) {
        lfo += 0.21 / sr;
        if (lfo > 1) lfo -= 1;
        let cl = 0;
        let cr = 0;
        for (let k = 0; k < 3; k++) {
          const line = lines[k]!;
          line.write(choir[k]!.tick(m));
          const sway = Math.sin((lfo + k * 0.37) * TAU * (1 + k));
          const v = cLp[k]!.tick(line.linear(sr * (0.028 + 0.019 * k + 0.004 * sway)));
          cl += v * (k === 0 ? 0.95 : k === 1 ? 0.62 : 0.3);
          cr += v * (k === 0 ? 0.3 : k === 1 ? 0.62 : 0.95);
        }
        const mid = (cl + cr) * 0.5;
        aah[0]!.tick(mid);
        aah[1]!.tick(mid);
        const shape = aah[0]!.band * 0.8 + aah[1]!.band * 0.6;
        voice[5] = mid * 0.5 + shape;
        spread = (cl - cr) * 0.5;
      }

      let yl = 0; // the throats, summed
      for (let k = 0; k < 6; k++) {
        const v = voice[k]!;
        sq[k] = sq[k]! + v * v;
        const s = v * norm[k]! * gainNow[k]! * (1 + poke * 0.6);
        heard[k] = heard[k]! + s * s;
        yl += s;
      }
      let yr = yl;
      const side = spread * norm[5]! * gainNow[5]! * 1.4;
      yl += side;
      yr -= side;

      // the scream
      if (scream >= 0) {
        const t = scream / sr;
        screamPos += 1.5 + 2.2 * Math.min(1, t / 0.5) + 0.12 * Math.sin(t * 61);
        const len = gulp.length;
        const at = (gw + Math.floor(screamPos)) % len;
        const f = screamPos - Math.floor(screamPos);
        const x = gulp[at]! * (1 - f) + gulp[(at + 1) % len]! * f;
        const shout = Math.sin(Math.max(-3, Math.min(3, x * 16 + (rand() - 0.5) * 0.9 + Math.sin(screamPos * 0.11) * 0.7)));
        screamBp.tick(shout);
        boomPhase += (TAU * (34 + 70 * Math.exp(-t * 7))) / sr;
        if (boomPhase > TAU) boomPhase -= TAU;
        const rise = Math.min(1, t / 0.008);
        const fall = t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) / 0.35);
        const a = screamLevel * rise * fall;
        const s = (screamBp.band * 0.9 + shout * 0.18) * a * (0.82 + 0.18 * Math.sin(t * TAU * 23));
        const boom = Math.sin(boomPhase) * a * 0.9 * Math.exp(-t * 4);
        yl += s + boom;
        yr += s * 0.9 + boom;
        scream++;
        if (t > 0.9) scream = -1;
      }

      yl += l * dryGain;
      yr += r * dryGain;
      well.tick(yl * 0.5, yr * 0.5);
      wet[0] = yl * (1 - wellAmt * 0.3) + well.left * wellAmt * 0.95;
      wet[1] = yr * (1 - wellAmt * 0.3) + well.right * wellAmt * 0.95;
      oL[i] = wet[0]!;
      oR[i] = wet[1]!;
    }
    const d = dSum / n;
    dryEnv = d + (dryEnv - d) * meanDecay;
    let all = 0;
    for (let k = 0; k < 6; k++) {
      const v = sq[k]! / n;
      own[k] = v + (own[k]! - v) * meanDecay;
      all += gainNow[k]!;
    }
    // while it screams the leveller holds still, or it would just turn the scream down
    if (scream < 0) level.run(dryL, dryR, oL, oR, n);
    else {
      for (let i = 0; i < n; i++) {
        oL[i] = Math.max(-0.7, Math.min(0.7, Math.tanh((oL[i]! * level.gain) / 0.7) * 0.7));
        oR[i] = Math.max(-0.7, Math.min(0.7, Math.tanh((oR[i]! * level.gain) / 0.7) * 0.7));
      }
    }
    now = Math.max(Math.sqrt(d), now * Math.exp(-dt / 0.06));
    loudest = Math.max(now, loudest * Math.exp(-dt / 2.5));
    const shape = loudest > 0 ? Math.max(0, Math.min(1, (now / loudest - 0.3) / 0.6)) : 0;
    const say = Math.min(1, shape * Math.min(1, loudest * 9) * (0.55 + Math.min(1, all) * 0.6));
    mouth += (say - mouth) * (1 - Math.exp(-dt / (say > mouth ? 0.015 : 0.09)));
    mouthOut = mouth;
    poke *= Math.exp(-dt / 0.55);
    meterN += n;
  }

  return {
    process,
    trigger(id, value) {
      if (id !== "poke" || value <= 0) return;
      poke = 1;
      scream = 0;
      screamPos = 0;
      screamLevel = Math.min(0.8, Math.max(0.28, Math.sqrt(dryEnv) * 3.2));
      screamBp.reset();
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      const m = Math.max(1, meterN);
      for (let k = 0; k < 6; k++) out[4 + k] = Math.min(1, Math.sqrt(heard[k]! / m) * 5);
      out[10] = mouthOut;
      out[11] = poke;
      heard.fill(0);
      meterN = 0;
    },
  };
}

const knob = (id: string, label: string, def: number, tip: string) => ({ id, label, min: 0, max: 1, def, tip });

const def: DspDef = {
  id: "thing",
  name: "The Thing in the Well",
  params: [
    knob("weight", "Weight", 0.45, "An octave underneath, and a sub note on the chord's root"),
    knob("growl", "Growl", 0.5, "Driven hard and chopped by vocal fry through a moving mouth"),
    knob("gurgle", "Gurgle", 0.25, "An octave under, bubbling through a wet resonance"),
    knob("whisper", "Whisper", 0.3, "The shape of your sound, spoken in breath and noise"),
    knob("shriek", "Shriek", 0.12, "An octave up, folded and screaming"),
    knob("choir", "Choir", 0.35, "Three slow copies: a fourth below, an octave below, a third above"),
    knob("hunger", "Hunger", 0.45, "How much of the original it keeps for itself"),
    knob("well", "Depth", 0.35, "The stone shaft ringing around it"),
  ],
  triggers: [{ id: "poke", label: "Poke it", tip: "It screams back the last thing it swallowed" }],
  meters: ["rms", "low", "mid", "high", ...THROATS, "mouth", "poke"],
  tailSec: 5,
  create,
};

export default def;
