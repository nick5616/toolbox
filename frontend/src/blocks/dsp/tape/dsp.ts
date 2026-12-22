/**
 * Tape stop and start: the sound slows to a halt, falling in pitch, and spins
 * back up when released, catching up with the song with a short crossfade.
 */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { Ramp } from "../lib/math";

const MAX_SEC = 8;

const def: DspDef = {
  id: "tape",
  name: "Tape stop",
  params: [
    { id: "stop", label: "Stop", min: 0, max: 1, def: 0, scale: "toggle", tip: "Slow the sound to a halt. Release to spin back up." },
    { id: "down", label: "Brake", min: 0.05, max: 4, def: 0.7, scale: "log", unit: "s", tip: "Time to stop." },
    { id: "up", label: "Spin up", min: 0.02, max: 2, def: 0.25, scale: "log", unit: "s", tip: "Time to get back to speed." },
  ],
  meters: ["speed"],
  tailSec: 0.1,
  fair: false,
  create({ sampleRate }) {
    const lines = [new DelayLine(MAX_SEC * sampleRate + 8), new DelayLine(MAX_SEC * sampleRate + 8)];
    let speed = 1;
    let lag = 1; // samples behind the live sound
    let active = false;
    const wet = new Ramp(0);
    const fade = Math.round(0.012 * sampleRate);
    return {
      process(b) {
        const stop = b.p[0]! >= 0.5;
        if (stop && (!active || (speed >= 1 && wet.end === 0))) {
          active = true;
          lag = 1;
          wet.to(1, fade);
        }
        const down = 1 / (b.p[1]! * sampleRate);
        const up = 1 / (b.p[2]! * sampleRate);
        for (let i = 0; i < b.n; i++) {
          const l = b.in.L[i]!;
          const r = b.in.R[i]!;
          lines[0]!.write(l);
          lines[1]!.write(r);
          if (!active) {
            b.out.L[i] = l;
            b.out.R[i] = r;
            continue;
          }
          speed = stop ? Math.max(0, speed - down) : Math.min(1, speed + up);
          lag = Math.min(MAX_SEC * sampleRate, lag + 1 - speed);
          if (!stop && speed >= 1 && wet.end !== 0) wet.to(0, fade);
          const w = wet.next();
          // The last crawl fades, so a halted tape is silent, not a held value.
          const g = Math.min(1, speed * 12) * w;
          b.out.L[i] = l * (1 - w) + lines[0]!.hermite(Math.max(2, lag)) * g;
          b.out.R[i] = r * (1 - w) + lines[1]!.hermite(Math.max(2, lag)) * g;
          if (!stop && w === 0 && wet.end === 0) active = false;
        }
      },
      reset() {
        lines[0]!.reset();
        lines[1]!.reset();
        speed = lag = 1;
        active = false;
        wet.jump(0);
      },
      meter(out) {
        out[0] = speed;
      },
    };
  },
};

export default def;
