/**
 * The Familiar: it listens to every part, keeps little mouthfuls of them (the
 * half second after an attack), and when the song leaves a gap it answers with
 * two or three of them on the sixteenth grid, retuned to the chord. A song that
 * leaves no gap for two bars gets answered over, at the tail of every other
 * bar. Appetite is how often and how much. Its choices come from the seed and what it heard, so
 * a replay says the same things at the same moments.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { mulberry32 } from "../lib/math";
import { copy, hzToMidi, Pitch, toChord } from "../deep-lib";

const SLOTS = 24;
const SLOT_SEC = 0.45;
const VOICES = 4;
/** Meters: appetite, gapness, mouthful count 0..1, singing level, note (MIDI), which part it came from, listening level, beak open, pan. */
export const FAMILIAR_METERS = 9;

interface Morsel {
  len: number;
  midi: number;
  from: number;
  full: boolean;
}
interface Voice {
  slot: number;
  at: number;
  rate: number;
  left: number;
  age: number;
  pan: number;
  gain: number;
}
interface Note {
  beat: number;
  slot: number;
  degree: number;
  dur: number;
  pan: number;
  /** Said whether or not the song has made room. */
  barge: boolean;
}

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const size = Math.round(sr * SLOT_SEC);
  const stock = Array.from({ length: SLOTS }, () => new Float32Array(size));
  const morsels: Morsel[] = Array.from({ length: SLOTS }, () => ({ len: 0, midi: 0, from: 0, full: false }));
  const fast = new Float64Array(8);
  const slow = new Float64Array(8);
  const filling = new Int32Array(8).fill(-1);
  const voices: Voice[] = Array.from({ length: VOICES }, () => ({ slot: 0, at: 0, rate: 1, left: 0, age: 0, pan: 0, gain: 0 }));
  const phrase: Note[] = [];
  const pitch = new Pitch(sr);
  let rand = mulberry32(seed + 17);
  let nextSlot = 0;
  let quick = 0;
  let long = 0;
  let still = 0;
  let lastStep = -1;
  let quiet = 0;
  let hush = -1e9;
  let room = 0;
  let treat = 0;
  let sing = 0;
  let note = 0;
  let from = 0;
  let ears = 0;
  let beak = 0;
  let panNow = 0;
  let gap = 0;
  let appetite = 0;
  const att = 1 - Math.exp(-1 / (0.003 * sr));
  const rel = 1 - Math.exp(-1 / (0.06 * sr));
  /** How fast the loudest thing lately is forgotten. */
  const fade = Math.exp(-1 / (3 * sr));

  function reset(): void {
    for (const s of stock) s.fill(0);
    for (const m of morsels) Object.assign(m, { len: 0, midi: 0, from: 0, full: false });
    fast.fill(0);
    slow.fill(0);
    filling.fill(-1);
    for (const v of voices) v.left = 0;
    phrase.length = 0;
    rand = mulberry32(seed + 17);
    nextSlot = 0;
    quick = long = still = quiet = sing = note = from = ears = beak = panNow = gap = 0;
    lastStep = -1;
    hush = -1e9;
    room = 0;
    treat = 0;
  }

  function keep(part: number): void {
    const slot = nextSlot;
    nextSlot = (nextSlot + 1) % SLOTS;
    // not one being sung from
    for (const v of voices) if (v.left > 0 && v.slot === slot) return;
    for (let k = 0; k < 8; k++) if (filling[k] === slot) return;
    const m = morsels[slot]!;
    m.len = 0;
    m.from = part;
    m.full = false;
    filling[part] = slot;
  }

  function compose(step: number, beat: number): void {
    const ready: number[] = [];
    for (let i = 0; i < SLOTS; i++) if (morsels[i]!.full) ready.push(i);
    if (!ready.length) return;
    const eager = treat > 0 ? 1 : appetite;
    // it takes its turn: mostly on the back half of a bar, and in a gap
    const at = step % 16;
    // nearly never over the top of the song, unless it is stuffed
    const chance = eager * eager * (0.02 * eager * eager + 1.3 * gap) * (at >= 8 ? 1.2 : 0.8) * (at % 2 ? 0.6 : 1);
    // nobody has drawn breath for two bars: it takes the end of every other one
    const barge = beat - room > 8 && at === 12 && Math.floor(step / 16) % 2 === 1 && rand() < eager * 1.2;
    if (!barge && rand() > chance && treat <= 0) return;
    const insist = barge || treat > 0;
    treat = 0;
    const count = 1 + Math.floor(rand() * (1 + eager * 2.5));
    const tuned = ready.filter((i) => morsels[i]!.midi > 0);
    const pool = tuned.length && rand() < 0.75 ? tuned : ready;
    const slot = pool[Math.floor(rand() * pool.length)]!;
    const pan = rand() * 1.2 - 0.6;
    let degree = Math.floor(rand() * 3) + 1;
    let t = (step + 1) / 4;
    for (let k = 0; k < count; k++) {
      const dur = rand() < 0.3 ? 0.5 : 0.25;
      phrase.push({ beat: t, slot, degree, dur, pan, barge: insist });
      t += dur;
      degree += rand() < 0.5 ? -1 : 1;
    }
    hush = Math.max(hush, t + (1 - eager) * 2);
  }

  function say(n: Note, chord: readonly number[], bpm: number): void {
    const v = voices.find((x) => x.left <= 0);
    const m = morsels[n.slot]!;
    if (!v || !m.full) return;
    let semis = 0;
    if (m.midi > 0) {
      // up into its own register, on a tone of the chord
      let midi = m.midi;
      while (midi < 62) midi += 12;
      while (midi > 79) midi -= 12;
      semis = midi - m.midi + toChord(midi, chord, n.degree);
      note = m.midi + semis;
    } else {
      semis = 0;
      note = 0;
    }
    v.slot = n.slot;
    v.rate = Math.pow(2, semis / 12);
    v.at = 0;
    v.age = 0;
    v.left = Math.round(Math.min(((n.dur * 60) / bpm) * sr * 0.92, (m.len - 2) / v.rate));
    v.pan = n.pan;
    v.gain = 2.2;
    from = m.from;
    panNow = n.pan;
  }

  function process(b: DspBlock): void {
    appetite = b.p[0]!;
    if (!b.playing) {
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    const parts = Math.min(8, b.aux.length);
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const beat = b.beat + i * perSample;
      const m = Math.abs(0.5 * (l + r));
      // a gap: the song has said nothing much for a good part of a beat
      quick += (m - quick) * (m > quick ? att : rel);
      long = Math.max(quick, long * fade);
      still = quick > Math.max(0.01, long * 0.22) ? 0 : still + 1;
      ears = quick;
      for (let k = 0; k < parts; k++) {
        const a = b.aux[k]!;
        const x = 0.5 * (a.L[i]! + a.R[i]!);
        const v = Math.abs(x);
        fast[k] = fast[k]! + (v - fast[k]!) * (v > fast[k]! ? att : rel);
        slow[k] = slow[k]! + (fast[k]! - slow[k]!) * rel * 0.25;
        const slot = filling[k]!;
        if (slot >= 0) {
          const mo = morsels[slot]!;
          stock[slot]![mo.len++] = x;
          if (mo.len >= size) {
            const f = pitch.of(stock[slot]!, Math.floor(size * 0.6), size);
            mo.midi = f > 0 ? hzToMidi(f) : 0;
            mo.full = true;
            filling[k] = -1;
          }
        } else if (fast[k]! > 0.03 && fast[k]! > slow[k]! * 2.2) keep(k);
      }
      const step = Math.floor(beat * 4 + 1e-6);
      if (step !== lastStep) {
        lastStep = step;
        const beats = still * perSample;
        gap = long > 0.02 ? Math.max(0, Math.min(1, (beats - 0.4) / 0.2)) : 0;
        quiet = gap;
        if (gap > 0.5) room = beat;
        if (treat > 0 || (appetite > 0.001 && beat >= hush)) compose(step, beat);
      }
      // the song comes back: unless it is very hungry, it stops talking
      while (phrase.length && beat >= phrase[0]!.beat - 1e-6) {
        const next = phrase.shift()!;
        if (next.barge || still > 0 || appetite > 0.9) say(next, b.chord, b.bpm);
      }
      let yl = 0;
      let yr = 0;
      for (let k = 0; k < VOICES; k++) {
        const v = voices[k]!;
        if (v.left <= 0) continue;
        const s = stock[v.slot]!;
        const j = Math.floor(v.at);
        const f = v.at - j;
        const x = j + 1 < s.length ? s[j]! + (s[j + 1]! - s[j]!) * f : 0;
        const env = Math.min(1, v.age / (0.004 * sr), v.left / (0.02 * sr));
        const g = x * env * v.gain;
        yl += g * (1 - Math.max(0, v.pan));
        yr += g * (1 + Math.min(0, v.pan));
        v.at += v.rate;
        v.age++;
        v.left--;
      }
      const s = Math.abs(yl) + Math.abs(yr);
      sing += (s * 0.5 - sing) * (s * 0.5 > sing ? att : rel);
      beak = sing;
      // a little of the room it lives in: brighter than the parts it took from
      // it may be loud, never past full scale
      b.out.L[i] = l + Math.tanh(yl);
      b.out.R[i] = r + Math.tanh(yr);
    }
  }

  return {
    process,
    reset,
    trigger(id) {
      if (id === "treat") {
        treat = 1;
        hush = -1e9;
      }
      if (id === "shush") {
        phrase.length = 0;
        for (const v of voices) v.left = Math.min(v.left, Math.round(0.02 * sr));
        hush = (lastStep + 1) / 4 + 8;
      }
    },
    meter(out) {
      out[0] = appetite;
      out[1] = quiet;
      out[2] = morsels.reduce((n, m) => n + (m.full ? 1 : 0), 0) / SLOTS;
      out[3] = sing;
      out[4] = note;
      out[5] = from;
      out[6] = ears;
      out[7] = Math.min(1, beak * 6);
      out[8] = panNow;
    },
  };
}

const def: DspDef = {
  id: "familiar",
  name: "The Familiar",
  params: [{ id: "appetite", label: "Appetite", min: 0, max: 1, def: 0, tip: "Fed, it answers more. At nothing it only listens." }],
  triggers: [
    { id: "treat", label: "A treat", tip: "It answers straight away." },
    { id: "shush", label: "Shush", tip: "Quiet for two bars." },
  ],
  meters: ["appetite", "gap", "stock", "sing", "note", "part", "ears", "beak", "pan"],
  tailSec: 0.5,
  fair: false,
  create,
};
export default def;
