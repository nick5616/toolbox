/**
 * Tempo-synced echo, straight or ping-pong. The loop has a soft clipper and
 * filters, so even past 100% feedback it saturates instead of running away.
 * Turn `send` to 0 to "echo out": what is already in the loop rings on.
 */
import type { DspDef } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { DcBlock, OnePole } from "../lib/filters";
import { Ramp, softClip } from "../lib/math";
import { DIVISIONS, divisionSec } from "../lib/sync";

const MAX_SEC = 4;

const def: DspDef = {
  id: "echo",
  name: "Echo",
  params: [
    { id: "time", label: "Time", min: 0, max: DIVISIONS.length - 3, def: 5, scale: "choice", choices: DIVISIONS.slice(0, -2), tip: "Gap between echoes, in note values of the song." },
    { id: "feedback", label: "Feedback", min: 0, max: 1.1, def: 0.45, tip: "How much of each echo feeds the next. Past 1 it holds and saturates." },
    { id: "mix", label: "Mix", min: 0, max: 1, def: 0.35, tip: "Level of the echoes." },
    { id: "pingpong", label: "Ping-pong", min: 0, max: 1, def: 0, scale: "toggle", tip: "Echoes swap sides." },
    { id: "tone", label: "Tone", min: -1, max: 1, def: -0.2, tip: "Left: each echo duller. Right: each echo thinner." },
    { id: "send", label: "Send", min: 0, max: 1, def: 1, tip: "How much new sound goes in. 0 leaves only what is echoing." },
  ],
  meters: ["level", "seconds"],
  // the longest gap between two echoes
  restSec: 4.1,
  tailSec: 8,
  create({ sampleRate }) {
    const lines = [new DelayLine(MAX_SEC * sampleRate + 8), new DelayLine(MAX_SEC * sampleRate + 8)];
    const lp = [new OnePole(), new OnePole()];
    const hp = [new OnePole(), new OnePole()];
    const dc = [new DcBlock(sampleRate), new DcBlock(sampleRate)];
    const fb = new Ramp(0.45);
    const mix = new Ramp(0.35);
    const send = new Ramp(1);
    const pp = new Ramp(0);
    // Two read heads, crossfaded, so a new time doesn't bend the pitch.
    let now = 0;
    let old = 0;
    const fade = new Ramp(1);
    let level = 0;
    let fresh = true;
    return {
      process(b) {
        const want = Math.round(Math.min(MAX_SEC, divisionSec(b.p[0]!, b.bpm)) * sampleRate);
        if (fresh) {
          fb.jump(b.p[1]!);
          mix.jump(b.p[2]!);
          send.jump(b.p[5]!);
          pp.jump(b.p[3]!);
        } else {
          fb.to(b.p[1]!, b.n);
          mix.to(b.p[2]!, b.n);
          send.to(b.p[5]!, b.n);
          pp.to(b.p[3]!, b.n);
        }
        if (fresh) {
          now = old = want;
          fresh = false;
        } else if (Math.abs(want - now) > 2 && fade.value >= 1) {
          old = now;
          now = want;
          fade.jump(0);
          fade.to(1, 0.03 * sampleRate);
        }
        const tone = b.p[4]!;
        const lpHz = tone < 0 ? 18000 * Math.pow(900 / 18000, -tone) : 18000;
        const hpHz = tone > 0 ? 30 * Math.pow(1500 / 30, tone) : 30;
        for (let c = 0; c < 2; c++) {
          lp[c]!.set(sampleRate, lpHz);
          hp[c]!.set(sampleRate, hpHz);
        }
        for (let i = 0; i < b.n; i++) {
          const f = fade.next();
          let tl = lines[0]!.at(now);
          let tr = lines[1]!.at(now);
          if (f < 1) {
            tl = tl * f + lines[0]!.at(old) * (1 - f);
            tr = tr * f + lines[1]!.at(old) * (1 - f);
          }
          const g = fb.next();
          const s = send.next();
          const p = pp.next();
          const il = b.in.L[i]! * s;
          const ir = b.in.R[i]! * s;
          // Ping-pong: the sound goes in on the left and the loop crosses over.
          const mono = 0.5 * (il + ir);
          let wl = il * (1 - p) + mono * p + g * (tl * (1 - p) + tr * p);
          let wr = ir * (1 - p) + g * (tr * (1 - p) + tl * p);
          wl = lp[0]!.tick(wl);
          wr = lp[1]!.tick(wr);
          wl -= hp[0]!.tick(wl);
          wr -= hp[1]!.tick(wr);
          lines[0]!.write(softClip(dc[0]!.tick(wl), 0.8));
          lines[1]!.write(softClip(dc[1]!.tick(wr), 0.8));
          const m = mix.next();
          b.out.L[i] = b.in.L[i]! + tl * m;
          b.out.R[i] = b.in.R[i]! + tr * m;
          level += (Math.abs(tl) + Math.abs(tr) - level) * 0.001;
        }
      },
      reset() {
        for (const l of lines) l.reset();
        for (const f of [...lp, ...hp, ...dc]) f.reset();
        fade.jump(1);
        level = 0;
        fresh = true;
      },
      meter(out) {
        out[0] = level;
        out[1] = now / sampleRate;
      },
    };
  },
};

export default def;
