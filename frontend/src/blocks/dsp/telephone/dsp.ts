/**
 * Telephone: one bar of one part is caught, then passed down a line of eight.
 * Sixteen slices stay on the grid; each listener rearranges, reverses, loses or
 * retunes two more of them (retuned slices land on tones of the chord) and
 * mumbles the earlier mistakes a little further. "In order" plays one listener
 * a bar. The caught bar is kept until you hang up.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { copy, hzToMidi, Pitch, toChord } from "../deep-lib";
import { generations, GENERATIONS, SLICES } from "./plan";

/** Meters: caught 0..1, generation heard, slice 0..15, position in the slice, semitones now, level. */
export const PHONE_METERS = 6;
const MAX_BAR = 6;

function create({ sampleRate: sr, seed }: { sampleRate: number; seed: number }): DspDevice {
  const max = Math.ceil(sr * MAX_BAR);
  const loopL = new Float32Array(max);
  const loopR = new Float32Array(max);
  const mono = new Float32Array(max);
  const notes = new Float32Array(SLICES);
  const gens = generations(seed);
  const pitch = new Pitch(sr);
  let len = 0;
  let filled = 0;
  let state = 0; // 0 waiting for a downbeat, 1 catching, 2 caught
  let analysed = 0;
  let lastPos = 1;
  let bars = 0;
  let lpL = 0;
  let lpR = 0;
  let wet = 0;
  let gen = 0;
  let slice = 0;
  let inside = 0;
  let semis = 0;
  let lvl = 0;
  const ease = 1 - Math.exp(-1 / (0.004 * sr));

  function reset(): void {
    loopL.fill(0);
    loopR.fill(0);
    mono.fill(0);
    notes.fill(0);
    len = filled = state = analysed = bars = gen = slice = 0;
    lastPos = 1;
    lpL = lpR = wet = inside = semis = lvl = 0;
  }

  /** A loop sample, `at` samples into the bar. */
  function read(c: Float32Array, at: number): number {
    const i = Math.floor(at);
    if (i < 0 || i >= len - 1) return i === len - 1 ? c[i]! : 0;
    return c[i]! + (c[i + 1]! - c[i]!) * (at - i);
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const who = p[0]!;
    const want = p[1]!;
    const chain = p[2]! >= 0.5;
    const lane = p[3]!;
    if (who !== lane || !b.playing) {
      if (who !== lane && state !== 0) reset();
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    // a slice a block is enough listening
    if (state === 2 && analysed < SLICES) {
      const end = Math.floor(((analysed + 1) * len) / SLICES);
      const f = pitch.of(mono, end, max);
      notes[analysed] = f > 0 ? hzToMidi(f) : 0;
      analysed++;
    }
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const beat = b.beat + i * perSample;
      const pos = (((beat / 4) % 1) + 1) % 1; // where in the bar
      const downbeat = pos < lastPos - 0.5;
      lastPos = pos;
      if (downbeat && state === 2) bars++;
      if (state === 0 && (downbeat || pos < 1e-4)) {
        state = 1;
        len = Math.min(max, Math.round((4 * 60 * sr) / b.bpm));
        filled = 0;
      }
      if (state === 1) {
        const at = Math.min(len - 1, Math.floor(pos * len));
        loopL[at] = l;
        loopR[at] = r;
        mono[at] = 0.5 * (l + r);
        if (++filled >= len - 1) {
          state = 2;
          bars = 0;
        }
      }
      let yl = l;
      let yr = r;
      gen = state === 2 ? (chain ? 1 + (Math.max(0, bars - 1) % GENERATIONS) : want) : 0;
      const on = state === 2 && gen > 0 && analysed >= SLICES;
      wet += ((on ? 1 : 0) - wet) * ease;
      if (wet > 1e-4 && state === 2) {
        slice = Math.min(SLICES - 1, Math.floor(pos * SLICES));
        inside = pos * SLICES - slice;
        const op = gens[Math.max(1, gen)]![slice]!;
        const size = len / SLICES;
        let x = inside * size;
        semis = 0;
        if (op.kind === "retuned") {
          const note = notes[op.src]!;
          semis = note > 0 ? toChord(note, b.chord, op.degree) : Math.sign(op.degree) * 12;
          x = (x * Math.pow(2, semis / 12)) % size;
        }
        if (op.kind === "stuttered") x = x % (size / 3);
        if (op.reverse) x = size - 1 - x;
        const at = op.src * size + Math.max(0, x);
        // a few ms at each end, so no cut ticks
        const edge = Math.min(1, (inside * size) / (0.003 * sr), ((1 - inside) * size) / (0.003 * sr));
        const g = op.kind === "lost" ? 0.12 : edge;
        const cut = op.mumble <= 0 ? 1 : 1 - Math.exp((-2 * Math.PI * (9000 * Math.pow(0.72, op.mumble))) / sr);
        lpL += (read(loopL, at) * g - lpL) * cut;
        lpR += (read(loopR, at) * g - lpR) * cut;
        const makeup = 1 + 0.05 * op.mumble;
        yl = l + (lpL * makeup - l) * wet;
        yr = r + (lpR * makeup - r) * wet;
      }
      lvl += (Math.abs(yl) - lvl) * 0.002;
      b.out.L[i] = yl;
      b.out.R[i] = yr;
    }
  }

  return {
    process,
    reset,
    trigger(id) {
      if (id === "redial") reset();
    },
    meter(out) {
      out[0] = state === 2 ? 1 : state === 1 ? Math.max(0.01, filled / Math.max(1, len)) : 0;
      out[1] = gen;
      out[2] = slice;
      out[3] = inside;
      out[4] = semis;
      out[5] = lvl;
    },
  };
}

const def: DspDef = {
  id: "telephone",
  name: "Telephone",
  params: [
    { id: "who", label: "Who is on the line", min: -1, max: 7, def: -1, scale: "int", tip: "One bar of this part is caught and passed on." },
    { id: "gen", label: "Listener", min: 0, max: GENERATIONS, def: 0, scale: "int", tip: "0 is the original; each one after mishears two more pieces." },
    { id: "chain", label: "In order", min: 0, max: 1, def: 0, scale: "toggle", tip: "One listener a bar, first to last." },
    { id: "lane", label: "Channel", min: 0, max: 7, def: 0, scale: "int" },
  ],
  triggers: [{ id: "redial", label: "Hang up and redial", tip: "Forgets the bar and catches the next one." }],
  meters: ["caught", "listener", "slice", "inside", "semis", "level"],
  tailSec: 0.1,
  fair: false,
  create,
};
export default def;
