/** Algorithmic reverb on a feedback delay network. */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { Fdn } from "../lib/fdn";
import { Ramp, softClip } from "../lib/math";

const def: DspDef = {
  id: "reverb",
  name: "Reverb",
  params: [
    { id: "mix", label: "Mix", min: 0, max: 1, def: 0.25, tip: "Dry to all room." },
    { id: "size", label: "Size", min: 0.3, max: 2, def: 1, tip: "A small box to a huge hall." },
    { id: "decay", label: "Decay", min: 0.2, max: 20, def: 2.4, scale: "log", unit: "s", tip: "Time to die away by 60 dB." },
    { id: "tone", label: "Tone", min: 0, max: 1, def: 0.55, tip: "Dark to bright tail." },
    { id: "predelay", label: "Predelay", min: 0, max: 0.25, def: 0.012, unit: "s", tip: "Gap before the room answers." },
    { id: "send", label: "Send", min: 0, max: 1, def: 1, tip: "How much new sound goes in. 0 leaves only the tail." },
  ],
  meters: ["level"],
  // once it is silent it stays silent
  restSec: 0.3,
  tailSec: 12,
  create({ sampleRate }) {
    const fdn = new Fdn(sampleRate);
    const pre = [new DelayLine(sampleRate / 4 + 8), new DelayLine(sampleRate / 4 + 8)];
    const mix = new Ramp(0.25);
    const send = new Ramp(1);
    const gap = new Ramp(1);
    let level = 0;
    let fresh = true;
    return {
      process(b) {
        fdn.set({ size: b.p[1]!, decay: b.p[2]!, brightness: b.p[3]!, lowCut: 0.25 });
        const d = Math.max(1, Math.round(b.p[4]! * sampleRate));
        if (fresh) {
          mix.jump(b.p[0]!);
          send.jump(b.p[5]!);
          gap.jump(d);
          fresh = false;
        } else {
          mix.to(b.p[0]!, b.n);
          send.to(b.p[5]!, b.n);
          gap.to(d, sampleRate / 10);
        }
        for (let i = 0; i < b.n; i++) {
          const s = send.next();
          pre[0]!.write(b.in.L[i]! * s);
          pre[1]!.write(b.in.R[i]! * s);
          const t = gap.next();
          fdn.tick(pre[0]!.linear(t), pre[1]!.linear(t));
          const m = mix.next();
          const dry = m < 0.5 ? 1 : 2 - 2 * m;
          const wet = m < 0.5 ? 2 * m : 1;
          b.out.L[i] = b.in.L[i]! * dry + softClip(fdn.left, 0.9) * wet;
          b.out.R[i] = b.in.R[i]! * dry + softClip(fdn.right, 0.9) * wet;
          level += (Math.abs(fdn.left) + Math.abs(fdn.right) - level) * 0.001;
        }
      },
      reset() {
        fdn.reset();
        pre[0]!.reset();
        pre[1]!.reset();
        level = 0;
        fresh = true;
      },
      meter(out) {
        out[0] = level;
      },
    };
  },
};

export default def;
