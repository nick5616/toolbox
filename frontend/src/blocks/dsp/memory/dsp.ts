/**
 * Memory: what was playing 8 bars ago comes back underneath. It is the sound
 * itself, kept as it went past, never a copy of the files, so it has every
 * move that was made then. Its own return is not recorded again.
 */
import type { DspDef } from "../../live-audio/types";
import { Ramp, softClip } from "../lib/math";

/** 8 bars at 40 BPM, and a little. */
const MAX_SEC = 50;
/** How loud the return is at full. */
export const MEMORY_GAIN = 0.7;

const def: DspDef = {
  id: "memory",
  name: "Memory",
  params: [
    { id: "amount", label: "Memory", min: 0, max: 1, def: 0, tip: "How much of 8 bars ago comes back." },
    { id: "bars", label: "Bars back", min: 1, max: 8, def: 8, scale: "int", tip: "How far back it reaches." },
  ],
  meters: ["level", "seconds", "ready"],
  tailSec: 16,
  fair: false,
  create({ sampleRate }) {
    const size = MAX_SEC * sampleRate;
    const l = new Float32Array(size);
    const r = new Float32Array(size);
    const amount = new Ramp(0);
    const fade = new Ramp(1);
    let w = 0;
    let written = 0;
    let now = 0;
    let old = 0;
    let level = 0;
    let ready = 0;
    let fresh = true;
    const read = (buf: Float32Array, back: number): number => (back > written ? 0 : buf[(w - back + size) % size]!);
    return {
      process(b) {
        const want = Math.min(size - 1, Math.round((b.p[1]! * 4 * 60 * sampleRate) / Math.max(40, b.bpm)));
        if (fresh) {
          amount.jump(b.p[0]!);
          now = old = want;
          fade.jump(1);
          fresh = false;
        } else {
          amount.to(b.p[0]!, 0.03 * sampleRate);
          if (Math.abs(want - now) > 2 && fade.value >= 1) {
            old = now;
            now = want;
            fade.jump(0);
            fade.to(1, 0.05 * sampleRate);
          }
        }
        for (let i = 0; i < b.n; i++) {
          const xl = b.in.L[i]!;
          const xr = b.in.R[i]!;
          const g = amount.next() * MEMORY_GAIN;
          const f = fade.next();
          let yl = read(l, now);
          let yr = read(r, now);
          if (f < 1) {
            yl = yl * f + read(l, old) * (1 - f);
            yr = yr * f + read(r, old) * (1 - f);
          }
          l[w] = xl;
          r[w] = xr;
          if (++w === size) w = 0;
          if (written < size) written++;
          level += (Math.abs(yl) + Math.abs(yr) - level) * 0.001;
          b.out.L[i] = g === 0 ? xl : softClip(xl + yl * g, 0.95);
          b.out.R[i] = g === 0 ? xr : softClip(xr + yr * g, 0.95);
        }
        ready = Math.min(1, written / now);
      },
      reset() {
        // The old sound is forgotten by count: clearing 50 s would stall the audio thread.
        w = written = 0;
        level = ready = 0;
        fresh = true;
      },
      meter(out) {
        out[0] = level;
        out[1] = now / sampleRate;
        out[2] = ready;
      },
    };
  },
};

export default def;
