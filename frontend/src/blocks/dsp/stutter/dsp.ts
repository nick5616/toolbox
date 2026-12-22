/**
 * Beat repeat. Switching it on lets one slice through while recording it, then
 * repeats that slice until it is switched off. The `grab` trigger takes a fresh
 * slice.
 */
import type { DspDef } from "../../live-audio/types";
import { Ramp } from "../lib/math";
import { DIVISIONS, divisionSec } from "../lib/sync";

const MAX_SEC = 4;

const def: DspDef = {
  id: "stutter",
  name: "Stutter",
  params: [
    { id: "on", label: "Repeat", min: 0, max: 1, def: 0, scale: "toggle", tip: "Hold the slice that starts now and repeat it." },
    { id: "size", label: "Slice", min: 0, max: DIVISIONS.length - 3, def: 2, scale: "choice", choices: DIVISIONS.slice(0, -2), tip: "Length of the repeated slice." },
    { id: "decay", label: "Fade", min: 0, max: 0.5, def: 0, tip: "Level lost with each repeat." },
    { id: "gap", label: "Chop", min: 0, max: 0.9, def: 0, tip: "Silence at the end of each repeat." },
  ],
  triggers: [{ id: "grab", label: "Grab", tip: "Take a new slice from here." }],
  meters: ["phase", "repeats"],
  tailSec: 0.05,
  fair: false,
  create({ sampleRate }) {
    const max = MAX_SEC * sampleRate;
    const bufL = new Float32Array(max);
    const bufR = new Float32Array(max);
    const wet = new Ramp(0);
    let held = false;
    let len = sampleRate / 4;
    let written = 0;
    let at = 0;
    let repeats = 0;
    let grab = false;
    const edge = Math.round(0.003 * sampleRate);
    return {
      process(b) {
        const on = b.p[0]! >= 0.5;
        const size = Math.max(edge * 4, Math.min(max, Math.round(divisionSec(b.p[1]!, b.bpm) * sampleRate)));
        if (on && (!held || grab)) {
          held = true;
          len = size;
          written = at = repeats = 0;
          wet.jump(0);
        }
        grab = false;
        if (!on) held = false;
        // A shorter slice takes effect at once, a longer one needs a new grab.
        if (held && size < len) len = size;
        const fade = b.p[2]!;
        const chop = b.p[3]!;
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          if (held && written < len) {
            bufL[written] = l;
            bufR[written] = r;
            written++;
          }
          let pos = at;
          if (held) {
            if (++at >= len) {
              at = 0;
              repeats++;
              if (repeats === 1) wet.to(1, edge);
            }
          } else {
            if (wet.end !== 0) wet.to(0, edge);
            if (wet.value > 0) at = (at + 1) % len;
          }
          pos = Math.min(pos, len - 1);
          const w = wet.next();
          if (w === 0) {
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          const open = Math.max(edge * 2, len * (1 - chop));
          let g = Math.min(1, pos / edge, Math.max(0, open - pos) / edge);
          g *= Math.pow(1 - fade, Math.max(0, repeats - 1));
          b.out.L[i] = l * (1 - w) + bufL[pos]! * g * w;
          b.out.R[i] = r * (1 - w) + bufR[pos]! * g * w;
        }
      },
      trigger(id) {
        if (id === "grab") grab = true;
      },
      reset() {
        held = grab = false;
        written = at = repeats = 0;
        wet.jump(0);
      },
      meter(out) {
        out[0] = held ? at / len : 0;
        out[1] = repeats;
      },
    };
  },
};

export default def;
