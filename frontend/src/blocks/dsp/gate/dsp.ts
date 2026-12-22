/** A rhythmic gate locked to the song's beat. */
import type { DspDef } from "../../live-audio/types";
import { Ramp } from "../lib/math";
import { DIVISIONS, divisionBeats } from "../lib/sync";

const def: DspDef = {
  id: "gate",
  name: "Gate",
  params: [
    { id: "rate", label: "Rate", min: 0, max: DIVISIONS.length - 3, def: 2, scale: "choice", choices: DIVISIONS.slice(0, -2), tip: "One opening per this note value." },
    { id: "depth", label: "Depth", min: 0, max: 1, def: 1, tip: "How far it closes." },
    { id: "width", label: "Open", min: 0.05, max: 0.95, def: 0.5, tip: "Share of each step that is open." },
    { id: "smooth", label: "Smooth", min: 0.001, max: 0.05, def: 0.004, scale: "log", unit: "s", tip: "How softly it opens and shuts." },
  ],
  meters: ["open"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const depth = new Ramp(1);
    let open = 1;
    let fresh = true;
    let free = 0; // beats, while the transport stands still
    return {
      process(b) {
        if (fresh) depth.jump(b.p[1]!);
        else depth.to(b.p[1]!, b.n);
        const len = divisionBeats(b.p[0]!);
        const width = b.p[2]!;
        const step = b.bpm / 60 / sampleRate;
        const k = 1 - Math.exp(-1 / (b.p[3]! * 0.35 * sampleRate));
        const start = b.playing ? b.beat : free;
        for (let i = 0; i < b.n; i++) {
          const phase = (((start + i * step) / len) % 1 + 1) % 1;
          const target = phase < width ? 1 : 0;
          if (fresh) {
            open = target;
            fresh = false;
          }
          open += (target - open) * k;
          const g = 1 - depth.next() * (1 - open);
          b.out.L[i] = b.in.L[i]! * g;
          b.out.R[i] = b.in.R[i]! * g;
        }
        free = start + b.n * step;
      },
      reset() {
        fresh = true;
        free = 0;
      },
      meter(out) {
        out[0] = open;
      },
    };
  },
};

export default def;
