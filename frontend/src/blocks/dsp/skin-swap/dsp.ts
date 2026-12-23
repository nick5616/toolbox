/**
 * Skin Swap: one part rebuilt out of little pieces of another. The donor is
 * learned as it plays (six seconds of it, described every 1024 samples by
 * loudness, brightness and pitch). Every hop, the body's pitch and brightness
 * choose a piece; it is retuned to the body's note, lined up with the piece
 * before it, and worn at the body's own loudness, sample by sample. So the
 * rhythm and the tune are the body's and the grain of the sound is the donor's.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { mulberry32 } from "../lib/math";
import { copy, Pitch, Ring } from "../deep-lib";

const SECONDS = 6;
const STEP = 1024;
const VOICES = 8;
/** Meters: working (0..1 learned), body level, out level, grain position in the donor 0..1, body pitch (MIDI), rate. */
export const SKIN_METERS = 6;

interface Piece {
  at: number;
  rms: number;
  zc: number;
  f0: number;
}
interface Voice {
  from: number;
  rate: number;
  age: number;
  len: number;
  gain: number;
}

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const donor = new Ring(Math.ceil(sr * SECONDS));
  const mono = new Float32Array(donor.size);
  const own = new Float32Array(4096);
  const pieces: Piece[] = Array.from({ length: Math.floor(donor.size / STEP) - 2 }, () => ({ at: -1, rms: 0, zc: 0, f0: 0 }));
  const voices: Voice[] = Array.from({ length: VOICES }, () => ({ from: 0, rate: 1, age: 1, len: 0, gain: 0 }));
  const pitch = new Pitch(sr);
  let rand = mulberry32(seed + 5);
  let heard = 0;
  let learned = 0;
  let loudest = 0;
  let hopAt = 0;
  let w = 0;
  let power = 0;
  let wet = 0;
  let streamPower = 0;
  let level = 0;
  let outLevel = 0;
  let where = 0;
  let midi = 0;
  let rateNow = 1;
  let last: Voice | null = null;
  const up = 1 - Math.exp(-1 / (0.002 * sr));
  const down = 1 - Math.exp(-1 / (0.02 * sr));
  const ease = 1 - Math.exp(-1 / (0.03 * sr));

  function reset(): void {
    donor.reset();
    mono.fill(0);
    own.fill(0);
    for (const p of pieces) p.at = -1;
    for (const v of voices) v.len = 0;
    rand = mulberry32(seed + 5);
    heard = learned = loudest = hopAt = w = power = streamPower = wet = level = outLevel = where = midi = 0;
    rateNow = 1;
    last = null;
  }

  function describe(end: number): void {
    let e = 0;
    let z = 0;
    let prev = 0;
    for (let i = end - 2048; i < end; i++) {
      if (i < 0) continue;
      const x = mono[i % donor.size]!;
      e += x * x;
      if (x >= 0 !== prev >= 0) z++;
      prev = x;
    }
    const p = pieces[learned % pieces.length]!;
    p.at = end - 2048;
    p.rms = Math.sqrt(e / 2048);
    p.zc = z;
    p.f0 = pitch.of(mono, end, donor.size);
    learned++;
    loudest = Math.max(loudest * 0.985, p.rms);
  }

  function spawn(len: number, hop: number): void {
    // what the body is doing now
    let z = 0;
    let prev = 0;
    for (let i = w - 1024; i < w; i++) {
      const x = i >= 0 ? own[i % 4096]! : 0;
      if (x >= 0 !== prev >= 0) z++;
      prev = x;
    }
    const f0 = pitch.of(own, w, 4096);
    midi = f0 > 0 ? 69 + 12 * Math.log2(f0 / 440) : 0;
    let best: Piece | null = null;
    let bestScore = Infinity;
    const have = Math.min(learned, pieces.length);
    for (let i = 0; i < have; i++) {
      const p = pieces[i]!;
      // still on the tape, with room to read forward
      if (p.at < 0 || p.at <= donor.w - donor.size + len * 4) continue;
      if (p.rms < loudest * 0.12) continue;
      const bright = f0 > 0 && p.f0 > 0 ? 0 : Math.abs(Math.log((p.zc + 4) / (2 * z + 4)));
      const kind = f0 > 0 === p.f0 > 0 ? 0 : 1.2;
      const score = bright + kind + rand() * 0.45;
      if (score < bestScore) {
        best = p;
        bestScore = score;
      }
    }
    if (!best) return;
    let rate = 1;
    if (f0 > 0 && best.f0 > 0) rate = Math.max(0.25, Math.min(4, f0 / best.f0));
    let from = best.at;
    // line the new piece up with where the last one is going, so periods add
    if (last && best.f0 > 0 && f0 > 0) {
      const period = Math.ceil(sr / best.f0);
      const goes = last.from + last.age * last.rate;
      let top = -Infinity;
      let shift = 0;
      for (let d = 0; d < period; d += 4) {
        let c = 0;
        for (let k = 0; k < 256; k += 4) c += donor.read(mono, goes + k * last.rate) * donor.read(mono, from + d + k * rate);
        if (c > top) {
          top = c;
          shift = d;
        }
      }
      from += shift;
    }
    const v = voices.find((x) => x.age >= x.len) ?? voices[0]!;
    v.from = Math.min(from, donor.w - len * rate - 2);
    v.rate = rate;
    v.age = 0;
    v.len = len;
    v.gain = (2 * hop) / len / Math.max(0.02, best.rms);
    last = v;
    rateNow = rate;
    where = ((donor.w - v.from) / donor.size) % 1;
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const body = p[0]!;
    const skin = p[1]!;
    const amount = p[2]!;
    const size = p[3]!;
    const lane = p[4]!;
    const src = b.aux[skin];
    if (lane !== body || skin < 0 || skin === body || !src || !b.playing) {
      if (lane !== body && heard > 0) reset();
      copy(b);
      return;
    }
    const len = 1024 + 4 * Math.round(size * 768);
    const hop = len >> 2;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const sl = src.L[i]!;
      const sr_ = src.R[i]!;
      donor.L[donor.w % donor.size] = sl;
      mono[donor.w % donor.size] = 0.5 * (sl + sr_);
      donor.w++;
      if (++heard % STEP === 0 && heard >= 2048) describe(donor.w);
      const m = 0.5 * (l + r);
      own[w % 4096] = m;
      w++;
      const sq = m * m;
      power += (sq - power) * (sq > power ? up : down);
      level = Math.sqrt(power);
      if (++hopAt >= hop) {
        hopAt = 0;
        if (learned > 6) spawn(len, hop);
      }
      let y = 0;
      for (let k = 0; k < VOICES; k++) {
        const v = voices[k]!;
        if (v.age >= v.len) continue;
        const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * v.age) / v.len);
        y += donor.read(mono, v.from + v.age * v.rate) * win * v.gain;
        v.age++;
      }
      // the pieces' own swells are ironed flat, so only the body's rhythm is left
      const s2 = y * y;
      streamPower += (s2 - streamPower) * (s2 > streamPower ? up : down);
      y *= level / (Math.sqrt(streamPower) + 0.05);
      outLevel += (Math.abs(y) - outLevel) * down;
      wet += ((learned > 8 ? amount : 0) - wet) * ease;
      b.out.L[i] = l + (y - l) * wet;
      b.out.R[i] = r + (y - r) * wet;
    }
  }

  return {
    process,
    reset,
    meter(out) {
      out[0] = Math.min(1, learned / 40);
      out[1] = level;
      out[2] = outLevel;
      out[3] = where;
      out[4] = midi;
      out[5] = rateNow;
    },
  };
}

const def: DspDef = {
  id: "skin-swap",
  name: "Skin Swap",
  params: [
    { id: "body", label: "Who wears it", min: -1, max: 7, def: -1, scale: "int", tip: "Keeps its rhythm and tune." },
    { id: "skin", label: "Whose skin", min: -1, max: 7, def: -1, scale: "int", tip: "Lends its sound." },
    { id: "wet", label: "Worn", min: 0, max: 1, def: 1, tip: "How much of the new skin you hear." },
    { id: "pieces", label: "Piece size", min: 0, max: 1, def: 0.4, tip: "Small pieces blur, big ones keep the donor's gestures." },
    { id: "lane", label: "Channel", min: 0, max: 7, def: 0, scale: "int" },
  ],
  meters: ["learned", "body", "out", "where", "note", "rate"],
  tailSec: 0.2,
  fair: false,
  create,
};
export default def;
