/**
 * Gearbox: time, in gears, on the beat. Everything is read back from a tape of
 * the last few seconds, a beat at a time: reverse plays the last beat backwards,
 * half plays each half bar's first beat at half speed, triplet deals the last
 * beat out in threes, double plays it twice at twice the speed. A gear goes in
 * on the next beat. The clutch holds the last eighth round and round while the
 * engine climbs; letting it out drops everything back on the next beat with a
 * kick. Shift without the clutch and two gears run against each other until the
 * bar comes round.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { copy, Ring } from "../deep-lib";

export const GEARS = ["Reverse", "Half-time", "Straight", "Triplet", "Double-time"];
export const STRAIGHT = 2;
/** Meters: revs 0..1, gear engaged, clutch held, grinding, slam 0..1, position in the beat, level. */
export const GEAR_METERS = 7;
const RPM = [0.25, 0.3, 0.45, 0.62, 0.85];

interface Head {
  gear: number;
  /** Absolute tape position, and speed. */
  pos: number;
  speed: number;
}

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const tape = new Ring(Math.ceil(sr * 12));
  const fade = Math.round(sr * 0.004);
  const a: Head = { gear: STRAIGHT, pos: 0, speed: 1 };
  const old: Head = { gear: STRAIGHT, pos: 0, speed: 1 };
  let fading = 0;
  let gear = STRAIGHT;
  let wanted = STRAIGHT;
  let held = false;
  let holdFrom = 0;
  let holdLen = 0;
  let holdAt = 0;
  let holdSaid = false;
  let dumping = false;
  let grind = false;
  let other = STRAIGHT;
  let slam = 0;
  let lp = 0;
  let lp2 = 0;
  let revs = 0.45;
  let lastBeat = -1;
  let level = 0;
  let inBeat = 0;
  let grit = 0;

  function reset(): void {
    tape.reset();
    Object.assign(a, { gear: STRAIGHT, pos: 0, speed: 1 });
    Object.assign(old, { gear: STRAIGHT, pos: 0, speed: 1 });
    fading = 0;
    gear = wanted = other = STRAIGHT;
    held = holdSaid = dumping = grind = false;
    holdFrom = holdLen = holdAt = slam = lp = lp2 = level = inBeat = grit = 0;
    revs = 0.45;
    lastBeat = -1;
  }

  /**
   * Where a gear reads at this instant. `beat` is the beat position, `now` the
   * tape position of the newest sample, `spb` samples per beat.
   */
  function where(g: number, beat: number, now: number, spb: number): [number, number] {
    const n = Math.floor(beat);
    const f = beat - n;
    const start = now - f * spb; // this beat's first sample
    const prev = start - spb;
    switch (g) {
      case 0:
        return [start - f * spb, -1];
      case 1: {
        const two = Math.floor(beat / 2) * 2;
        const s = now - (beat - two) * spb;
        return [s + ((beat - two) * spb) / 2, 0.5];
      }
      case 3: {
        const k = Math.floor(f * 3);
        return [prev + (k * spb) / 4 + (f - k / 3) * spb, 1];
      }
      case 4:
        return [prev + ((f * 2) % 1) * spb, 2];
      default:
        return [now, 1];
    }
  }

  function retarget(head: Head, g: number, beat: number, now: number, spb: number): void {
    const [pos, speed] = where(g, beat, now, spb);
    head.gear = g;
    head.pos = pos;
    head.speed = speed;
  }

  function process(b: DspBlock): void {
    const p = b.p;
    const stick = p[0]!;
    const clutch = p[1]! >= 0.5;
    if (!b.playing) {
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    const spb = 1 / perSample;
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      tape.push(l, r);
      const now = tape.w - 1;
      const beat = b.beat + i * perSample;
      const n = Math.floor(beat + 1e-6);
      inBeat = beat - Math.floor(beat);
      const onBeat = n !== lastBeat;
      const onBar = onBeat && ((n % 4) + 4) % 4 === 0;
      lastBeat = n;

      if (clutch && !held) {
        // time hangs on the last eighth heard
        held = true;
        dumping = false;
        holdLen = Math.max(512, Math.round(spb / 2));
        holdFrom = now - holdLen;
        holdAt = 0;
        holdSaid = false;
        grind = false;
      }
      if (!clutch && held && !dumping) dumping = true;

      if (stick !== wanted) {
        if (!held && wanted !== stick) {
          // no clutch: both at once until the bar
          other = gear;
          grind = true;
        }
        wanted = stick;
      }
      if (dumping && onBeat) {
        // the dump: back in gear, on the beat, with everything
        held = dumping = false;
        slam = 1;
        Object.assign(old, a);
        gear = wanted;
        retarget(a, gear, beat, now, spb);
        fading = Math.round(fade / 4);
      } else if (!held && onBeat && (gear !== wanted || (gear !== STRAIGHT && (gear !== 1 || ((n % 2) + 2) % 2 === 0)))) {
        Object.assign(old, a);
        gear = wanted;
        retarget(a, gear, beat, now, spb);
        fading = fade;
      } else if (!held && (a.gear === 3 || a.gear === 4)) {
        // the joins inside a beat
        const [pos] = where(a.gear, beat, now, spb);
        if (Math.abs(pos - a.pos) > 64) {
          Object.assign(old, a);
          a.pos = pos;
          fading = fade;
        }
      }
      if (grind && onBar && gear === wanted) grind = false;

      if (gear === STRAIGHT) a.pos = now;
      let yl = a.gear === STRAIGHT ? l : tape.read(tape.L, a.pos);
      let yr = a.gear === STRAIGHT ? r : tape.read(tape.R, a.pos);
      if (fading > 0) {
        const t = fading / fade;
        const ol = old.gear === STRAIGHT ? l : tape.read(tape.L, old.pos);
        const or = old.gear === STRAIGHT ? r : tape.read(tape.R, old.pos);
        const g = Math.cos((t * Math.PI) / 2);
        const h = Math.sin((t * Math.PI) / 2);
        yl = yl * g + ol * h;
        yr = yr * g + or * h;
        old.pos += old.speed;
        fading--;
      }
      a.pos += a.speed;

      if (grind) {
        // the old gear is still turning
        const [pos] = where(other, beat, now, spb);
        const gl = other === STRAIGHT ? l : tape.read(tape.L, pos);
        const gr = other === STRAIGHT ? r : tape.read(tape.R, pos);
        grit += (2 * Math.PI * (31 + 9 * inBeat)) / sr;
        const teeth = 0.72 + 0.38 * Math.sign(Math.sin(grit));
        yl = Math.tanh((yl + gl) * 0.85 * teeth);
        yr = Math.tanh((yr + gr) * 0.85 * teeth);
      }

      if (held) {
        const x = holdAt % holdLen;
        const edge = Math.min(1, x / fade, (holdLen - x) / fade);
        const hl = tape.read(tape.L, holdFrom + x) * edge;
        const hr = tape.read(tape.R, holdFrom + x) * edge;
        // the longer it hangs, the duller and the tighter
        const age = holdAt * perSample;
        const k = 1 - Math.exp((-2 * Math.PI * Math.max(500, 9000 / (1 + age))) / sr);
        lp += (hl - lp) * k;
        lp2 += (hr - lp2) * k;
        holdAt += 1;
        if (age > 2 && holdLen > 1500 && x === holdLen - 1) holdLen = Math.round(holdLen / 2);
        if (age > 2 && holdLen > 1500) holdSaid = true;
        const into = holdSaid ? 1 : Math.min(1, holdAt / fade);
        yl = yl + (lp - yl) * into;
        yr = yr + (lp2 - yr) * into;
      }
      if (slam > 1e-3) {
        yl += (Math.tanh(yl * 2.4) * 0.92 - yl) * slam;
        yr += (Math.tanh(yr * 2.4) * 0.92 - yr) * slam;
        slam *= 1 - 1 / (0.09 * sr);
      } else slam = 0;

      const goal = held ? Math.min(1, 0.6 + holdAt * perSample * 0.12) : RPM[gear]! + (grind ? 0.15 : 0);
      level += (Math.abs(yl) - level) * 0.002;
      revs += (goal + level * 0.25 - revs) * (8 / sr);
      b.out.L[i] = yl;
      b.out.R[i] = yr;
    }
  }

  return {
    process,
    reset,
    meter(out) {
      out[0] = Math.min(1, revs);
      out[1] = gear;
      out[2] = held ? 1 : 0;
      out[3] = grind ? 1 : 0;
      out[4] = slam;
      out[5] = inBeat;
      out[6] = level;
    },
  };
}

const def: DspDef = {
  id: "gearbox",
  name: "Gearbox",
  params: [
    { id: "gear", label: "Gear", min: 0, max: 4, def: STRAIGHT, scale: "choice", choices: GEARS, tip: "What the song does with each beat." },
    { id: "clutch", label: "Clutch", min: 0, max: 1, def: 0, scale: "toggle", tip: "Held: time hangs. Let go: it slams back in on the beat." },
  ],
  meters: ["revs", "gear", "clutch", "grind", "slam", "beat", "level"],
  tailSec: 0.1,
  fair: false,
  create,
};
export default def;
