/**
 * Wrong Door: four impossible rooms along a corridor. 0 is the corridor (the
 * sound as it is); 1 next door to the party, 2 inside a violin, 3 under ice,
 * 4 in somebody's mouth. Between two doors you hear both, equal power, and the
 * walk itself is eased so no step can click.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { DelayLine } from "../lib/delay";
import { Fdn } from "../lib/fdn";
import { Svf } from "../lib/filters";
import { softClip } from "../lib/math";
import { copy } from "../deep-lib";

export const ROOMS = ["The corridor", "Next door to the party", "Inside a violin", "Under ice", "In somebody's mouth"];
/** Meters: walk position, level, mouth openness (vowel), kick through the wall. */
export const DOOR_METERS = 4;

interface Room {
  run(l: number, r: number, beat: number): void;
  reset(): void;
  L: number;
  R: number;
}

function party(sr: number): Room {
  const lp = [0, 1, 2, 3].map((i) => new Svf().set(sr, i < 2 ? 330 : 420, 0.75));
  const thud = new Svf().set(sr, 74, 4);
  const thud2 = new Svf().set(sr, 74, 4);
  const hall = new Fdn(sr);
  hall.set({ size: 0.55, decay: 0.7, brightness: 0.05, lowCut: 0.15 });
  return {
    L: 0,
    R: 0,
    run(l, r) {
      lp[0]!.tick(l);
      lp[1]!.tick(r);
      lp[2]!.tick(lp[0]!.low);
      lp[3]!.tick(lp[1]!.low);
      thud.tick(l);
      thud2.tick(r);
      hall.tick(lp[2]!.low, lp[3]!.low);
      this.L = softClip(lp[2]!.low * 0.9 + thud.band * 0.16 + hall.left * 0.55);
      this.R = softClip(lp[3]!.low * 0.9 + thud2.band * 0.16 + hall.right * 0.55);
    },
    reset() {
      for (const f of [...lp, thud, thud2]) f.reset();
      hall.reset();
    },
  };
}

/** The wooden box's own resonances (Hz, sharpness, level). */
const WOOD: ReadonlyArray<[number, number, number]> = [
  [275, 18, 1], [405, 22, 0.7], [460, 25, 1], [550, 28, 0.85], [700, 14, 0.5], [1050, 16, 0.45],
  [1500, 14, 0.3], [2300, 9, 0.55], [2750, 10, 0.6], [3400, 8, 0.45], [4600, 8, 0.2],
];
function violin(sr: number): Room {
  const l = WOOD.map(([f, q]) => new Svf().set(sr, f, q));
  const r = WOOD.map(([f, q]) => new Svf().set(sr, f * 1.011, q));
  const stringL = new DelayLine(2048);
  const stringR = new DelayLine(2048);
  const d = sr / 293.66; // the open D string hums along
  return {
    L: 0,
    R: 0,
    run(il, ir) {
      const a = il + stringL.linear(d) * 0.5;
      const b = ir + stringR.linear(d * 1.5) * 0.5;
      stringL.write(a);
      stringR.write(b);
      let yl = 0;
      let yr = 0;
      for (let i = 0; i < WOOD.length; i++) {
        const g = WOOD[i]![2] / WOOD[i]![1];
        l[i]!.tick(a);
        r[i]!.tick(b);
        yl += l[i]!.band * g * 3.2;
        yr += r[i]!.band * g * 3.2;
      }
      this.L = softClip(yl);
      this.R = softClip(yr);
    },
    reset() {
      for (const f of [...l, ...r]) f.reset();
      stringL.reset();
      stringR.reset();
    },
  };
}

function ice(sr: number): Room {
  const wl = new DelayLine(Math.ceil(sr * 0.03));
  const wr = new DelayLine(Math.ceil(sr * 0.03));
  const lpl = new Svf().set(sr, 950, 0.9);
  const lpr = new Svf().set(sr, 950, 0.9);
  const sheet = new Fdn(sr);
  sheet.set({ size: 1.7, decay: 5, brightness: 0.95, lowCut: 0.7 });
  const pl = [2093, 3136].map((f) => new Svf().set(sr, f, 45));
  const pr = [2637, 3951].map((f) => new Svf().set(sr, f, 45));
  let phase = 0;
  return {
    L: 0,
    R: 0,
    run(il, ir) {
      phase += (2 * Math.PI * 0.31) / sr;
      wl.write(il);
      wr.write(ir);
      lpl.tick(wl.linear(sr * (0.007 + 0.0022 * Math.sin(phase))));
      lpr.tick(wr.linear(sr * (0.008 + 0.0022 * Math.sin(phase * 1.31 + 2))));
      let tl = 0;
      let tr = 0;
      for (let i = 0; i < 2; i++) {
        pl[i]!.tick(il);
        pr[i]!.tick(ir);
        tl += pl[i]!.band * 0.03;
        tr += pr[i]!.band * 0.03;
      }
      sheet.tick(lpl.low * 0.45 + tl, lpr.low * 0.45 + tr);
      this.L = softClip(lpl.low * 0.75 + sheet.left * 0.95 + tl);
      this.R = softClip(lpr.low * 0.75 + sheet.right * 0.95 + tr);
    },
    reset() {
      wl.reset();
      wr.reset();
      for (const f of [lpl, lpr, ...pl, ...pr]) f.reset();
      sheet.reset();
      phase = 0;
    },
  };
}

const VOWELS: ReadonlyArray<[number, number, number]> = [
  [800, 1150, 2800], // a
  [450, 800, 2830], // o
  [350, 2000, 2800], // e
  [300, 870, 2240], // u
];
function mouth(sr: number, state: { open: number }): Room {
  const l = [new Svf(), new Svf(), new Svf()];
  const r = [new Svf(), new Svf(), new Svf()];
  const tl = new DelayLine(1024);
  const tr = new DelayLine(1024);
  const f = [800, 1150, 2800];
  let n = 0;
  let wetL = 0;
  let wetR = 0;
  return {
    L: 0,
    R: 0,
    run(il, ir, beat) {
      if ((n++ & 31) === 0) {
        // the mouth says one vowel a beat, sliding
        const i = Math.floor(beat);
        const t = beat - i;
        const a = VOWELS[((i % 4) + 4) % 4]!;
        const b = VOWELS[(((i + 1) % 4) + 4) % 4]!;
        const k = t * t * (3 - 2 * t);
        for (let j = 0; j < 3; j++) {
          f[j] = a[j]! + (b[j]! - a[j]!) * k;
          l[j]!.set(sr, f[j]!, 7 + j * 3);
          r[j]!.set(sr, f[j]! * 1.015, 7 + j * 3);
        }
        state.open = (f[0]! - 300) / 500;
      }
      const a = il + wetL * 0.45;
      const b = ir + wetR * 0.45;
      let yl = 0;
      let yr = 0;
      for (let j = 0; j < 3; j++) {
        const g = j === 0 ? 0.32 : j === 1 ? 0.2 : 0.12;
        l[j]!.tick(a);
        r[j]!.tick(b);
        yl += l[j]!.band * g;
        yr += r[j]!.band * g;
      }
      // wet, close walls
      tl.write(yl);
      tr.write(yr);
      wetL = tl.linear(sr * 0.0023);
      wetR = tr.linear(sr * 0.0029);
      this.L = softClip((yl + wetL * 0.6) * 1.1);
      this.R = softClip((yr + wetR * 0.6) * 1.1);
    },
    reset() {
      for (const x of [...l, ...r]) x.reset();
      tl.reset();
      tr.reset();
      n = 0;
      wetL = wetR = 0;
    },
  };
}

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const state = { open: 0 };
  const rooms = [party(sr), violin(sr), ice(sr), mouth(sr, state)];
  const live = [false, false, false, false];
  let at = 0;
  let level = 0;
  let thump = 0;
  const ease = 1 - Math.exp(-1 / (0.09 * sr));

  function reset(): void {
    rooms.forEach((r) => r.reset());
    live.fill(false);
    at = level = thump = 0;
  }

  function process(b: DspBlock): void {
    const want = b.p[0]!;
    if (want <= 0 && at < 1e-3) {
      if (live.some(Boolean)) reset();
      at = 0;
      copy(b);
      return;
    }
    const perSample = b.playing ? b.bpm / 60 / sr : 0;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      // at most eight doors a second, however far the hand jumped
      at += Math.max(-8 / sr, Math.min(8 / sr, (want - at) * ease));
      const low = Math.min(3, Math.floor(at));
      const t = at - low;
      const wa = Math.cos((t * Math.PI) / 2);
      const wb = Math.sin((t * Math.PI) / 2);
      let yl = 0;
      let yr = 0;
      for (let k = 0; k <= 4; k++) {
        const w = k === low ? wa : k === low + 1 ? wb : 0;
        if (k === 0) {
          yl += l * w;
          yr += r * w;
          continue;
        }
        const room = rooms[k - 1]!;
        if (w > 1e-4) {
          if (!live[k - 1]) {
            room.reset();
            live[k - 1] = true;
          }
          room.run(l, r, b.beat + i * perSample);
          yl += room.L * w;
          yr += room.R * w;
        } else live[k - 1] = false;
      }
      b.out.L[i] = yl;
      b.out.R[i] = yr;
      level += (Math.abs(yl) - level) * 0.002;
      thump += (Math.abs(l + r) * 0.5 - thump) * (Math.abs(l + r) * 0.5 > thump ? 0.01 : 0.0006);
    }
  }

  return {
    process,
    reset,
    meter(out) {
      out[0] = at;
      out[1] = level;
      out[2] = state.open;
      out[3] = thump;
    },
  };
}

const def: DspDef = {
  id: "wrong-door",
  name: "Wrong Door",
  params: [{ id: "walk", label: "Down the corridor", min: 0, max: 4, def: 0, tip: "Which room the sound is happening in." }],
  meters: ["walk", "level", "mouth", "kick"],
  tailSec: 5.5,
  fair: false,
  create,
};
export default def;
