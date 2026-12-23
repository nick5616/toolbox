/**
 * Geode: eight crystals of six partials each, 48 tuned resonators.
 *
 * Each resonator is a rotating two-number state (a damped phasor), so retuning
 * it can never add energy: a chord change glides and nothing blows up. A second
 * set of states takes the strikes, so a tapped crystal rings even at Crack 0 and
 * a strike never fools the level match.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { KWeight } from "../lib/loudness";
import { Bands, CEILING, rng, softClip } from "./bands";
import { CHORD_KINDS, CRYSTALS, heldChord, NOTE_NAMES, voice } from "./chords";
import { ChordEar } from "./listen";

export const PARTIALS = 6;
const MODES = CRYSTALS * PARTIALS;
/** Meter layout: [rms, low, mid, high], 8 crystal energies, 8 MIDI notes, 48 partial energies. */
export const GEODE_METERS = 4 + CRYSTALS * 2 + MODES;

/** Partial ratios: a string, then glass, then a struck bar. */
const STRING = [1, 2, 3, 4, 5, 6];
const GLASS = [1, 2.32, 4.25, 6.63, 9.38, 12.22];
const BAR = [1, 2.756, 5.404, 8.933, 13.34, 18.64];

export function partialRatio(p: number, bend: number): number {
  const [a, b, t] = bend < 0.5 ? [STRING, GLASS, bend * 2] : [GLASS, BAR, bend * 2 - 1];
  return a[p]! + (b[p]! - a[p]!) * t;
}

/** Decay time in seconds of the fundamental for a Ring setting. */
export const ringSeconds = (ring: number): number => 0.08 * (10 / 0.08) ** ring;

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const x = new Float64Array(MODES);
  const y = new Float64Array(MODES);
  const sx = new Float64Array(MODES); // struck states
  const sy = new Float64Array(MODES);
  const freq = new Float64Array(MODES);
  const cos = new Float64Array(MODES);
  const sin = new Float64Array(MODES);
  const rad = new Float64Array(MODES);
  const gin = new Float64Array(MODES);
  const panL = new Float64Array(MODES);
  const panR = new Float64Array(MODES);
  const gain = new Float64Array(MODES); // weight of this mode in the sum
  // Worked out once a block from the four above, so the sample loops multiply less.
  const turnC = new Float64Array(MODES);
  const turnS = new Float64Array(MODES);
  const sumLW = new Float64Array(MODES);
  const sumRW = new Float64Array(MODES);
  const notes = new Float32Array(CRYSTALS);
  const scratch = new Int32Array(12);
  const boost = new Float64Array(CRYSTALS);
  const bands = new Bands(sr);
  const ear = new ChordEar(sr);
  const energy = new Float32Array(MODES);
  let random = rng(seed);
  const pan = new Float64Array(CRYSTALS);
  for (let c = 0; c < CRYSTALS; c++) pan[c] = [0, -0.45, 0.45, -0.7, 0.7, -0.2, 0.25, 0.85][c]!;

  // input band (Cut): one-pole pairs per channel
  let hpL = 0;
  let hpR = 0;
  let hpL2 = 0;
  let hpR2 = 0;
  let lpL = 0;
  let lpR = 0;
  let lpL2 = 0;
  let lpR2 = 0;

  // loudness is weighed the way the mixer weighs it
  const weigh = [new KWeight(sr), new KWeight(sr), new KWeight(sr), new KWeight(sr)] as const;
  let inPow = 0;
  let wetPow = 0;
  let match = 0.6;
  let struck = 0; // energy left in the strike bank
  let tuned = false;
  let glintStep = -1;
  let glintAt = 0;
  let glintNext = 0;
  let glintCrystal = -1;
  let clock = 0;
  let shatter = -1;
  let shatterAt = 0;
  let wetNow = 0;

  function strike(c: number, velocity: number): void {
    for (let p = 0; p < PARTIALS; p++) {
      const m = c * PARTIALS + p;
      if (freq[m]! > sr * 0.45) continue;
      sx[m] = sx[m]! + (velocity * 0.34) / (1 + p * p * 0.35);
    }
    struck = 1;
  }

  function reset(): void {
    x.fill(0);
    y.fill(0);
    sx.fill(0);
    sy.fill(0);
    boost.fill(0);
    energy.fill(0);
    hpL = hpR = hpL2 = hpR2 = lpL = lpR = lpL2 = lpR2 = 0;
    weigh.forEach((w) => w.reset());
    inPow = wetPow = 0;
    match = 0.6;
    struck = 0;
    tuned = false;
    glintStep = -1;
    glintCrystal = -1;
    glintAt = glintNext = clock = 0;
    shatter = -1;
    random = rng(seed);
    bands.reset();
    ear.reset();
  }

  function process(b: DspBlock): void {
    const n = b.n;
    const p = b.p;
    const crack = p[0]!;
    const facets = p[1]!;
    const bend = p[2]!;
    const ring = p[3]!;
    const shine = p[4]!;
    const glint = Math.round(p[5]!);
    const sync = p[6]! > 0.5;
    const cutLo = p[7]!;
    // the band never closes completely
    const cutHi = Math.max(p[8]!, cutLo * 2.5);
    const root = Math.round(p[9]!);
    const kind = Math.round(p[10]!);

    // ---- what chord ----
    let chord: readonly number[] = b.chord;
    if (root > 0) chord = heldChord(root - 1, kind);
    const listening = chord.length === 0;
    if (listening) chord = ear.chord;
    voice(chord, notes, scratch);

    // ---- glint: one crystal at a time ----
    if (glint > 0) {
      let step = false;
      if (sync && b.playing) {
        const s = Math.floor(b.beat * 2);
        step = s !== glintStep;
        glintStep = s;
      } else {
        glintAt += n / sr;
        if (glintAt >= glintNext) {
          glintAt = 0;
          glintNext = sync ? 30 / Math.max(40, b.bpm) : 0.11 + random() * 0.34;
          step = true;
        }
      }
      if (step) {
        glintCrystal = glint === 1 ? (glintCrystal + 1) % CRYSTALS : Math.floor(random() * CRYSTALS);
        // a small ping, only as loud as what is coming in
        const ping = Math.sqrt(inPow) * crack * 0.55;
        if (ping > 0.004) strike(glintCrystal, Math.min(0.3, ping));
      }
    } else glintCrystal = -1;
    const bk = 1 - Math.exp(-n / (sr * 0.03));
    for (let c = 0; c < CRYSTALS; c++) boost[c] = boost[c]! + ((c === glintCrystal ? 1 : 0) - boost[c]!) * bk;

    if (shatter >= 0 && clock >= shatterAt) {
      strike(shatter, 0.55);
      shatter = shatter + 1 >= CRYSTALS ? -1 : shatter + 1;
      shatterAt = clock + sr * 0.055;
    }
    clock += n;

    // ---- tune (once per block, gliding) ----
    const glide = tuned ? 1 - Math.exp(-n / (sr * 0.07)) : 1;
    tuned = true;
    const t60 = ringSeconds(ring);
    for (let c = 0; c < CRYSTALS; c++) {
      const f0 = 440 * 2 ** ((notes[c]! - 69) / 12);
      const tilt = Math.exp((shine - 0.5) * 3 * (c / (CRYSTALS - 1) - 0.5));
      const glintGain = glint > 0 ? 0.6 + 2.2 * boost[c]! : 1;
      for (let q = 0; q < PARTIALS; q++) {
        const m = c * PARTIALS + q;
        const want = f0 * partialRatio(q, bend);
        const f = tuned && freq[m]! > 0 ? freq[m]! * (want / freq[m]!) ** glide : want;
        freq[m] = f;
        const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
        cos[m] = Math.cos(w);
        sin[m] = Math.sin(w);
        const r = Math.exp(-6.91 / ((t60 / (1 + q * 0.4)) * sr));
        rad[m] = r;
        // constant noise power in, whatever the ring
        gin[m] = Math.sqrt(1 - r * r);
        const audible = f < sr * 0.45 ? Math.min(1, Math.max(0, facets - q)) : 0;
        gain[m] = audible * tilt * glintGain * (q + 1) ** -(1.5 - 1.35 * shine);
        const at = ((pan[c]! + (q % 2 ? 0.12 : -0.12) * q * 0.4 + 1) * Math.PI) / 4;
        panL[m] = Math.cos(Math.max(0, Math.min(Math.PI / 2, at))) * Math.SQRT2;
        panR[m] = Math.sin(Math.max(0, Math.min(Math.PI / 2, at))) * Math.SQRT2;
      }
    }

    // ---- sound ----
    for (let m = 0; m < MODES; m++) {
      turnC[m] = rad[m]! * cos[m]!;
      turnS[m] = rad[m]! * sin[m]!;
      sumLW[m] = gain[m]! * panL[m]!;
      sumRW[m] = gain[m]! * panR[m]!;
    }

    const aHp = 1 - Math.exp((-2 * Math.PI * cutLo) / sr);
    const aLp = 1 - Math.exp((-2 * Math.PI * Math.min(cutHi, sr * 0.45)) / sr);
    const wet = Math.sin((crack * Math.PI) / 2);
    const dry = Math.cos((crack * Math.PI) / 2);
    wetNow = wet;
    const L = b.in.L;
    const R = b.in.R;
    const oL = b.out.L;
    const oR = b.out.R;
    let blockIn = 0;
    let blockWet = 0;
    let strikePeak = 0;
    const active = struck > 1e-5;
    for (let i = 0; i < n; i++) {
      const l = L[i]!;
      const r = R[i]!;
      const mono = (l + r) * 0.5;
      bands.push(mono);
      if (listening) ear.push(mono);
      hpL += aHp * (l - hpL);
      hpR += aHp * (r - hpR);
      const h1 = l - hpL;
      const h2 = r - hpR;
      hpL2 += aHp * (h1 - hpL2);
      hpR2 += aHp * (h2 - hpR2);
      lpL += aLp * (h1 - hpL2 - lpL);
      lpR += aLp * (h2 - hpR2 - lpR);
      lpL2 += aLp * (lpL - lpL2);
      lpR2 += aLp * (lpR - lpR2);
      let sumL = 0;
      let sumR = 0;
      const inL = lpL2;
      const inR = lpR2;
      for (let m = 0; m < MODES; m++) {
        const xm = x[m]!;
        const ym = y[m]!;
        const c = turnC[m]!;
        const q = turnS[m]!;
        const ny = q * xm + c * ym;
        x[m] = c * xm - q * ym + (m & 1 ? inR : inL) * gin[m]!;
        y[m] = ny;
        sumL += ny * sumLW[m]!;
        sumR += ny * sumRW[m]!;
      }
      let kL = 0;
      let kR = 0;
      if (active) {
        for (let m = 0; m < MODES; m++) {
          const xm = sx[m]!;
          const ym = sy[m]!;
          const ny = turnS[m]! * xm + turnC[m]! * ym;
          sx[m] = turnC[m]! * xm - turnS[m]! * ym;
          sy[m] = ny;
          kL += ny * panL[m]!;
          kR += ny * panR[m]!;
        }
        const a = Math.abs(kL) + Math.abs(kR);
        if (a > strikePeak) strikePeak = a;
      }
      const wl = weigh[0].tick(l);
      const wr = weigh[1].tick(r);
      const ml = weigh[2].tick(sumL);
      const mr = weigh[3].tick(sumR);
      blockIn += wl * wl + wr * wr;
      blockWet += ml * ml + mr * mr;
      // untouched sound stays untouched; anything added stays under the ceiling
      const top = active || wet > 0 ? 1 - (1 - CEILING) * Math.min(1, wet * 4 + (active ? 1 : 0)) : 1;
      const yl = l * dry + sumL * match * wet + kL * 0.55;
      const yr = r * dry + sumR * match * wet + kR * 0.55;
      oL[i] = top >= 1 ? yl : softClip(yl, top);
      oR[i] = top >= 1 ? yr : softClip(yr, top);
    }
    if (active) struck = strikePeak;

    // ---- level match: hold the ringing near what goes in ----
    const bi = blockIn / (2 * n);
    const bw = blockWet / (2 * n);
    const k = 1 - Math.exp(-n / (sr * 0.2));
    if (bi > 2e-6) {
      inPow += (bi - inPow) * k;
      wetPow += (bw - wetPow) * k;
      if (wetPow > 1e-12) {
        const want = Math.min(240, Math.max(0.02, Math.sqrt(inPow / wetPow)));
        const speed = 1 - Math.exp(-n / (sr * (want < match ? 0.07 : 0.09)));
        match += (want - match) * speed;
        // a sudden chord of resonance is turned down at once, not after the fact
        if (bw * match * match > bi * 6 && bw * match * match > inPow * 8) match = Math.sqrt(Math.max(bi * 6, inPow * 8) / bw);
      }
    }

    // ---- energies for the picture, and denormals away ----
    for (let m = 0; m < MODES; m++) {
      const a = Math.abs(x[m]!) + Math.abs(y[m]!);
      const s = Math.abs(sx[m]!) + Math.abs(sy[m]!);
      if (a < 1e-18) x[m] = y[m] = 0;
      if (s < 1e-18) sx[m] = sy[m] = 0;
      energy[m] = Math.min(1.5, a * gain[m]! * match * wet * 3.2 + s * 3);
    }
  }

  return {
    process,
    trigger(id, value) {
      if (id === "strike") strike(Math.min(CRYSTALS - 1, Math.max(0, Math.floor(value * CRYSTALS))), 0.7);
      else if (id === "shatter") {
        shatter = 0;
        shatterAt = clock;
      }
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      for (let c = 0; c < CRYSTALS; c++) {
        let e = 0;
        for (let q = 0; q < PARTIALS; q++) {
          const v = energy[c * PARTIALS + q]!;
          out[4 + CRYSTALS * 2 + c * PARTIALS + q] = v;
          e += v * v;
        }
        out[4 + c] = Math.min(1.5, Math.sqrt(e));
        out[4 + CRYSTALS + c] = notes[c]!;
      }
      void wetNow;
    },
  };
}

const def: DspDef = {
  id: "geode",
  name: "Geode",
  params: [
    { id: "crack", label: "Crack", min: 0, max: 1, def: 0.62, tip: "Dry to fully crystal" },
    { id: "facets", label: "Facets", min: 1, max: 6, def: 4, tip: "How many partials ring in each crystal" },
    { id: "bend", label: "Bend", min: 0, max: 1, def: 0.12, tip: "Stretches the partials apart: strings, then glass, then metal" },
    { id: "ring", label: "Ring", min: 0, max: 1, def: 0.55, tip: "Decay, from a pluck to a long bloom" },
    { id: "shine", label: "Shine", min: 0, max: 1, def: 0.55, tip: "Balance between low and high crystals" },
    { id: "glint", label: "Glint", min: 0, max: 2, def: 0, scale: "choice", choices: ["Off", "In order", "At random"], tip: "Notes sparkle one at a time" },
    { id: "sync", label: "On the beat", min: 0, max: 1, def: 1, scale: "toggle", tip: "Glint in eighth notes, or whenever it likes" },
    { id: "cutLo", label: "Cut low", min: 20, max: 2000, def: 90, scale: "log", unit: "Hz", tip: "Nothing below this feeds the crystals" },
    { id: "cutHi", label: "Cut high", min: 500, max: 18000, def: 12000, scale: "log", unit: "Hz", tip: "Nothing above this feeds the crystals" },
    { id: "chord", label: "Chord", min: 0, max: 12, def: 0, scale: "choice", choices: ["Follow the song", ...NOTE_NAMES], tip: "Follow the song, or hold one root" },
    { id: "kind", label: "Kind", min: 0, max: CHORD_KINDS.length - 1, def: 3, scale: "choice", choices: [...CHORD_KINDS], tip: "The held chord's flavour (unused while following)" },
  ],
  triggers: [
    { id: "strike", label: "Strike", tip: "Rings one crystal" },
    { id: "shatter", label: "Strike them all", tip: "Rings every crystal, low to high" },
  ],
  meters: ["rms", "low", "mid", "high", ...Array.from({ length: CRYSTALS }, (_, i) => `crystal${i}`), ...Array.from({ length: CRYSTALS }, (_, i) => `note${i}`), ...Array.from({ length: MODES }, (_, i) => `mode${i}`)],
  tailSec: 11,
  create,
};

export default def;
