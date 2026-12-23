/**
 * Misprint: two printings of one sound. The first plate is the sound put
 * through cheap ink (drive) and coarse dots (fewer bits, held samples). The
 * second is the same, late and at another pitch, through a phase vocoder so it
 * stays clean. "Reprint" runs the second plate through the press again. A paper
 * jam catches the last eighth note and drags it round, a semitone lower each time.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { OnePole } from "../lib/filters";
import { PhaseVocoder } from "../lib/pitch";
import { Bands } from "../geode/bands";
import { Leveller } from "../thing/level";

/** Meters: rms, low, mid, high, delay (s), semitones, second plate level, jam (0 or passes). */
export const MISPRINT_METERS = 8;

/** Beats behind, for the upper part of Shift's travel. */
const NOTES = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
export const DOUBLE_UP_TO = 0.4;
/** Seconds the second plate is behind. */
export function printDelay(shift: number, bpm: number): number {
  if (shift <= DOUBLE_UP_TO) return (shift / DOUBLE_UP_TO) ** 2 * 0.06;
  const i = Math.min(NOTES.length - 1, Math.floor(((shift - DOUBLE_UP_TO) / (1 - DOUBLE_UP_TO)) * NOTES.length));
  return (NOTES[i]! * 60) / Math.max(40, Math.min(240, bpm || 120));
}
export const printNote = (shift: number): string =>
  shift <= DOUBLE_UP_TO ? "" : ["1/16", "1/8", "3/16", "1/4", "3/8", "1/2", "3/4", "1 bar"][Math.min(7, Math.floor(((shift - DOUBLE_UP_TO) / (1 - DOUBLE_UP_TO)) * 8))]!;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const bands = new Bands(sr);
  const level = new Leveller(sr, 0.5);
  const voc = new PhaseVocoder(sr > 30000 ? 2048 : 1024);
  const line = new DelayLine(Math.ceil(sr * 6.5));
  const lp = [new OnePole(), new OnePole(), new OnePole()];
  const held = [0, 0, 0];
  const peak = [0, 0, 0];
  let count = 0;
  let delay = 0;
  let delayFrom = 0;
  let delayFade = 0;
  let pitched = 0;
  let shifted = 0; // last vocoder output, for reprinting
  // the jam
  const tape = new Float32Array(Math.ceil(sr * 1.6));
  let tw = 0;
  let jam = 0;
  let jamAt = 0;
  let jamLen = 1;
  let jamStart = 0;
  let passes = 0;
  let second = 0;
  let secondN = 0;
  let wantJam = false;
  const fadeLen = Math.round(sr * 0.03);
  const dryL = new Float32Array(128);
  const dryR = new Float32Array(128);

  function reset(): void {
    bands.reset();
    level.reset();
    voc.reset();
    line.reset();
    lp.forEach((f) => f.reset());
    held.fill(0);
    peak.fill(0);
    tape.fill(0);
    count = delay = delayFrom = delayFade = pitched = shifted = 0;
    tw = jam = jamAt = jamStart = passes = second = secondN = 0;
    wantJam = false;
  }

  function process(b: DspBlock): void {
    const n = b.n;
    const p = b.p;
    const shift = p[0]!;
    const semis = p[1]!;
    const dots = p[2]!;
    const ink = p[3]!;
    const plate = p[4]!;
    const reprint = p[5]!;
    const want = Math.max(1, Math.round(printDelay(shift, b.bpm) * sr));
    if (delay === 0) delay = want;
    if (delayFade === 0 && Math.abs(want - delay) > 1) {
      delayFrom = delay;
      delay = want;
      delayFade = fadeLen;
    }
    if (wantJam && jam === 0) {
      jamLen = Math.min(tape.length - 1, Math.round((30 / Math.max(40, Math.min(240, b.bpm || 120))) * sr));
      jamStart = (tw - jamLen + tape.length) % tape.length;
      jam = 1;
      jamAt = 0;
      passes = 0;
    } else if (!wantJam && jam) {
      jam = 0;
      passes = 0;
    }
    const semitones = semis - (jam ? Math.min(12, passes) : 0);
    voc.ratio = 2 ** (semitones / 12);
    const wantPitched = Math.abs(semitones) < 0.03 ? 0 : 1;
    const drive = 1 + ink * ink * 9;
    const norm = 0.5 / Math.tanh(drive * 0.5);
    const coarse = Math.min(1, dots + (jam ? passes * 0.03 : 0));
    const levels = 2 ** (13 - coarse * 10.6);
    const hold = 1 + Math.floor(coarse * coarse * 9 * (sr / 48000));
    for (const f of lp) f.set(sr, 19000 * (3600 / 19000) ** coarse);
    const wide = Math.min(1, shift * 2.4 + Math.abs(semis) / 7) * 0.65;
    const aL = Math.cos(((1 - wide) * Math.PI) / 4) * Math.SQRT2;
    const aR = Math.sin(((1 - wide) * Math.PI) / 4) * Math.SQRT2;
    const bL = Math.cos(((1 + wide) * Math.PI) / 4) * Math.SQRT2;
    const bR = Math.sin(((1 + wide) * Math.PI) / 4) * Math.SQRT2;

    const print = (c: number, x: number, due: boolean): number => {
      let y = ink > 0 ? x + (Math.tanh(x * drive) * norm - x) * Math.min(1, ink * 1.6) : x;
      if (coarse > 0.005) {
        const a = Math.abs(y);
        peak[c] = a > peak[c]! ? a : peak[c]! * (1 - 30 / sr);
        if (due) {
          // the steps follow the level, so quiet things survive the dots
          const s = (peak[c]! + 1e-4) / levels;
          held[c] = Math.round(y / s) * s;
        }
        y = lp[c]!.tick(held[c]!);
      }
      return y;
    };

    const inL = b.in.L;
    const inR = b.in.R;
    const oL = b.out.L;
    const oR = b.out.R;
    for (let i = 0; i < n; i++) {
      let l = inL[i]!;
      let r = inR[i]!;
      dryL[i] = l;
      dryR[i] = r;
      bands.push((l + r) * 0.5);
      if (jam) {
        const edge = Math.min(1, Math.min(jamAt, jamLen - jamAt) / (sr * 0.004));
        const x = tape[(jamStart + jamAt) % tape.length]! * edge;
        l = r = x;
        if (++jamAt >= jamLen) {
          jamAt = 0;
          passes++;
        }
      } else {
        tape[tw] = (l + r) * 0.5;
        tw = tw + 1 === tape.length ? 0 : tw + 1;
      }
      const due = count === 0;
      count = count + 1 >= hold ? 0 : count + 1;
      const a = print(0, l, due);
      const c = print(1, r, due);
      const mono = print(2, (l + r) * 0.5, due);
      line.write(mono + shifted * reprint * 0.85);
      // the pitched copy comes out of the vocoder `latency` late, so read that much sooner
      let straight = line.at(delay);
      let early = line.at(Math.max(1, delay - voc.latency));
      if (delayFade > 0) {
        const t = delayFade / fadeLen;
        straight += (line.at(delayFrom) - straight) * t;
        early += (line.at(Math.max(1, delayFrom - voc.latency)) - early) * t;
        delayFade--;
      }
      const v = voc.tick(early);
      pitched += (wantPitched - pitched) * 0.002;
      shifted = straight + (v - straight) * pitched;
      const two = shifted * plate;
      second += two * two;
      secondN++;
      const one = 1 - plate * 0.18;
      oL[i] = a * one * aL + two * bL;
      oR[i] = c * one * aR + two * bR;
    }
    level.run(dryL, dryR, oL, oR, n);
  }

  return {
    process,
    trigger(id, value) {
      if (id === "jam") wantJam = value > 0.5;
    },
    reset,
    meter(out) {
      bands.read(out, 0);
      out[4] = delay / sr;
      out[5] = 12 * Math.log2(voc.ratio);
      out[6] = Math.min(1, Math.sqrt(second / Math.max(1, secondN)) * 3);
      out[7] = jam ? passes + 1 : 0;
      second = 0;
      secondN = 0;
    },
  };
}

const def: DspDef = {
  id: "misprint",
  name: "Misprint",
  params: [
    { id: "shift", label: "Shift", min: 0, max: 1, def: 0.24, tip: "How late the second printing is: a doubling, then note values" },
    { id: "pitch", label: "Pitch", min: -12, max: 12, def: 0.12, unit: "st", tip: "Pitch of the second printing, up to an octave" },
    { id: "dots", label: "Dot size", min: 0, max: 1, def: 0.2, tip: "Bigger dots are fewer bits and a slower sample rate" },
    { id: "ink", label: "Ink", min: 0, max: 1, def: 0.35, tip: "Saturation" },
    { id: "plate", label: "Second plate", min: 0, max: 1, def: 0.85, tip: "How heavily the second printing is inked" },
    { id: "reprint", label: "Reprint", min: 0, max: 0.8, def: 0, tip: "Sends the second printing through the press again" },
  ],
  triggers: [{ id: "jam", label: "Paper jam", tip: "Catches the last eighth note and drags it round, lower each time" }],
  meters: ["rms", "low", "mid", "high", "delay", "semis", "second", "jam"],
  tailSec: 8,
  create,
};

export default def;
