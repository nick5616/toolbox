/**
 * Washing Line: delay throws, done for you. It follows one part for the end of
 * a phrase (it was singing, now it has stopped), takes the last word (back to
 * the last breath, at most a beat), and hangs it in the gap: the word again
 * on the grid, each time further off and duller, until the part starts again.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { copy, Ring } from "../deep-lib";

/** Meters: hung so far, how many copies swinging, singing 0..1, throw level, age of the newest 0..1, word length 0..1. */
export const LINE_METERS = 6;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const tape = new Ring(Math.ceil(sr * 6));
  const word = [new Float32Array(Math.ceil(sr * 2.6)), new Float32Array(Math.ceil(sr * 2.6))] as const;
  let len = 0;
  let env = 0;
  let loud = 0;
  let singing = false;
  let since = 0; // samples singing
  let quiet = 0;
  let start = 0; // tape position of the word
  let low = 0;
  let age = -1; // samples since the word was hung
  let every = 1;
  let hung = 0;
  let lpL = 0;
  let lpR = 0;
  let out = 0;
  let stop = 0;
  let n = 0;

  function reset(): void {
    tape.reset();
    word[0].fill(0);
    word[1].fill(0);
    len = env = loud = since = quiet = start = low = hung = lpL = lpR = out = stop = n = 0;
    singing = false;
    age = -1;
    every = 1;
  }

  function hang(end: number, spb: number): void {
    const from = Math.max(start, end - Math.min(word[0].length - 1, Math.round(spb)));
    len = end - from;
    if (len < sr * 0.08) return;
    for (let i = 0; i < len; i++) {
      const fade = Math.min(1, i / (0.006 * sr), (len - i) / (0.03 * sr));
      word[0][i] = tape.read(tape.L, from + i) * fade;
      word[1][i] = tape.read(tape.R, from + i) * fade;
    }
    age = 0;
    stop = 0;
    hung++;
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const who = p[0]!;
    const amount = p[1]!;
    const every_ = p[2]!;
    const lane = p[3]!;
    if (who !== lane || !b.playing) {
      if (who !== lane && n > 0) reset();
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    const spb = 1 / perSample;
    const gapBeats = [0.5, 0.75, 1][Math.round(every_)] ?? 0.75;
    const sq = 1 - Math.exp(-1 / (0.012 * sr));
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      tape.push(l, r);
      n++;
      const m = 0.5 * (l + r);
      env += (m * m - env) * sq;
      const e = Math.sqrt(env);
      loud = Math.max(e, loud * (1 - 1 / (6 * sr)));
      const on = e > Math.max(0.012, loud * 0.16);
      if (on) {
        if (!singing) {
          singing = true;
          since = 0;
          start = tape.w - 1 - Math.round(0.02 * sr);
        }
        quiet = 0;
        since++;
        // a breath between words: the next word starts after the dip
        if (e < loud * 0.3) low++;
        else {
          if (low > 0.03 * sr) start = tape.w - 1 - Math.round(0.015 * sr);
          low = 0;
        }
      } else if (singing) {
        if (++quiet > spb * 0.4) {
          singing = false;
          low = 0;
          if (since > spb * 0.75 && amount > 0) hang(tape.w - 1 - quiet + Math.round(0.03 * sr), spb);
        }
      }
      // it gets out of the way as soon as the part is back
      if (singing && since > 0.08 * sr && age >= 0) stop = Math.max(stop, 1e-6);
      let yl = l;
      let yr = r;
      if (age >= 0) {
        every = Math.round(gapBeats * spb);
        // the first copy lands on the grid after the word ends
        const beat = b.beat + i * perSample;
        if (age === 0) {
          const next = Math.ceil(beat / gapBeats + 1e-6) * gapBeats;
          age = -0 + 1;
          start = tape.w + Math.round((next - beat) * spb);
        }
        const t = tape.w - start;
        let wl = 0;
        let wr = 0;
        let alive = false;
        for (let k = 0; k < 7; k++) {
          const x = t - k * every;
          const g = 1.8 * amount * Math.pow(0.7, k);
          if (x < len) alive = true;
          if (x < 0 || x >= len) continue;
          const side = k & 1 ? 0.35 : 1;
          wl += word[0][x]! * g * (k & 1 ? 1 : side);
          wr += word[1][x]! * g * (k & 1 ? side : 1);
        }
        if (stop > 0) stop = Math.min(1, stop + 1 / (0.12 * sr));
        const keep = 1 - stop;
        const cut = 1 - Math.exp((-2 * Math.PI * Math.max(900, 7000 - (t / every) * 1100)) / sr);
        lpL += (wl * keep - lpL) * cut;
        lpR += (wr * keep - lpR) * cut;
        yl = l + lpL;
        yr = r + lpR;
        out += (Math.abs(lpL) + Math.abs(lpR) - out) * 0.001;
        age++;
        if (!alive || stop >= 1) {
          age = -1;
          lpL = lpR = 0;
        }
      } else out *= 0.999;
      b.out.L[i] = yl;
      b.out.R[i] = yr;
    }
  }

  return {
    process,
    reset,
    meter(m) {
      m[0] = hung;
      m[1] = age < 0 ? 0 : Math.max(0, Math.min(7, Math.floor((tape.w - start) / every) + 1));
      m[2] = singing ? 1 : 0;
      m[3] = out;
      m[4] = age < 0 ? 0 : Math.min(1, age / (every * 7));
      m[5] = len / (2.6 * sr);
    },
  };
}

const def: DspDef = {
  id: "washing-line",
  name: "Washing Line",
  params: [
    { id: "who", label: "Whose words", min: -1, max: 7, def: -1, scale: "int", tip: "The part whose phrase ends get caught." },
    { id: "amount", label: "How loud they hang", min: 0, max: 1, def: 0.7, tip: "Level of the thrown word." },
    { id: "every", label: "Spacing", min: 0, max: 2, def: 1, scale: "choice", choices: ["1/8", "dotted 1/8", "1/4"], tip: "How far apart the copies land." },
    { id: "lane", label: "Channel", min: 0, max: 7, def: 0, scale: "int" },
  ],
  meters: ["hung", "copies", "singing", "level", "age", "word"],
  tailSec: 5,
  fair: false,
  create,
};
export default def;
