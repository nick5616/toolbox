/**
 * Undertow: the reverse-reverb swell into a downbeat, without bouncing
 * anything. Each bar's first quarter beat is kept and, over the next beat,
 * given a long room offline. Pull, and that room plays backwards so that it
 * ends on the next downbeat, while the music thins out in front of it. The
 * downbeat itself arrives untouched.
 */
import type { DspBlock, DspDef, DspDevice } from "../../live-audio/types";
import { Fdn } from "../lib/fdn";
import { Svf } from "../lib/filters";
import { copy } from "../deep-lib";

/** Meters: ready 0..1, pulling 0..1 (how far out the sea is), swell level, length in beats, landed flash. */
export const UNDERTOW_METERS = 5;
const MAX_SEC = 9;
const CHUNK = 1024;

function create({ sampleRate: sr }: { sampleRate: number; seed: number }): DspDevice {
  const max = Math.ceil(sr * MAX_SEC);
  const hit = new Float32Array(Math.ceil(sr * 0.5));
  // one wave to play, one cooking
  let waveL = new Float32Array(max);
  let waveR = new Float32Array(max);
  let backL = new Float32Array(max);
  let backR = new Float32Array(max);
  let nextLoud = 1;
  const room = new Fdn(sr);
  const hp = [new Svf(), new Svf()];
  let hitLen = 0;
  let hitNeed = 0;
  let made = 0;
  let size = 0;
  let readyLen = 0;
  let loud = 1;
  let energy = 0;
  let lastBar = -1;
  let pending = false;
  let total = 0;
  let left = 0;
  let level = 0;
  let out = 0;
  let landed = 0;
  let beats = 4;

  function reset(): void {
    hit.fill(0);
    for (const w of [waveL, waveR, backL, backR]) w.fill(0);
    room.reset();
    hp.forEach((f) => f.reset());
    hitLen = hitNeed = made = size = readyLen = total = left = 0;
    level = out = landed = energy = 0;
    loud = 1;
    lastBar = -1;
    pending = false;
  }

  /** A bit of the room each block; 8 beats of it are ready within a beat. */
  function cook(): void {
    for (let k = 0; k < CHUNK && made < size; k++, made++) {
      const x = made < hitLen ? hit[made]! : 0;
      room.tick(x, x);
      // the room, and the hit itself at its mouth: that is the last thing sucked in
      backL[made] = room.left + x * 0.35;
      backR[made] = room.right + x * 0.35;
      if (made < 0.5 * sr) energy += room.left * room.left + room.right * room.right;
    }
    if (made >= size) {
      const early = Math.sqrt(energy / Math.max(1, Math.min(size, sr)));
      nextLoud = early > 1e-5 ? Math.min(24, 0.22 / early) : 0;
    }
  }

  function process(b: DspBlock): void {
    beats = Math.round(b.p[0]!);
    const depth = b.p[1]!;
    if (!b.playing) {
      copy(b);
      return;
    }
    const perSample = b.bpm / 60 / sr;
    if (made < size && hitLen >= hitNeed) cook();
    // a finished wave replaces the old one between pulls
    if (size > 0 && made >= size && left === 0) {
      [waveL, backL] = [backL, waveL];
      [waveR, backR] = [backR, waveR];
      readyLen = size;
      loud = nextLoud;
      size = made = 0;
    }
    for (let i = 0; i < b.n; i++) {
      const l = b.in.L[i]!;
      const r = b.in.R[i]!;
      const beat = b.beat + i * perSample;
      const bar = Math.floor(beat / 4 + 1e-6);
      if (bar !== lastBar) {
        lastBar = bar;
        // keep this downbeat
        hitLen = 0;
        hitNeed = Math.min(hit.length, Math.round(0.25 / perSample));
        size = 0;
        made = 0;
        energy = 0;
      }
      if (hitLen < hitNeed) {
        const fade = Math.min(1, hitLen / 96, (hitNeed - hitLen) / 480);
        hit[hitLen++] = 0.5 * (l + r) * fade;
        if (hitLen === hitNeed) {
          room.reset();
          room.set({ size: 1.2, decay: ((beats / perSample) / sr) * 1.1, brightness: 0.75, lowCut: 0.35 });
          size = Math.min(max, Math.round(beats / perSample) + 1);
          made = 0;
        }
      }
      if (pending && readyLen > 0 && left === 0) {
        const toBar = Math.round(((bar + 1) * 4 - beat) / perSample);
        const want = Math.min(readyLen, Math.round(beats / perSample));
        // aim at a downbeat far enough off for most of the pull to fit, and set off
        // once it is near enough: an 8-beat pull crosses a bar line
        let n = toBar;
        while (n < Math.max(0.5 / perSample, want * 0.6)) n += Math.round(4 / perSample);
        if (n <= want) {
          total = left = n;
          pending = false;
        }
      }
      let yl = l;
      let yr = r;
      if (left > 0) {
        const u = 1 - left / total; // 0 → 1 as the wave comes in
        const k = Math.min(1, (total - left) / 480, left / 48);
        const rise = (0.2 + 0.8 * u * u) * k * loud;
        const wl = Math.tanh(waveL[left]! * rise);
        const wr = Math.tanh(waveR[left]! * rise);
        if (((total - left) & 31) === 0) {
          const f = 30 * Math.pow(60, u * depth);
          hp.forEach((q) => q.set(sr, f, 0.8));
        }
        hp[0]!.tick(l);
        hp[1]!.tick(r);
        const duck = 1 - 0.7 * depth * u * u;
        // the music returns in the last 4 ms, whole on the downbeat
        const back = Math.min(1, left / (0.004 * sr));
        yl = l + (hp[0]!.high * duck + wl - l) * back;
        yr = r + (hp[1]!.high * duck + wr - r) * back;
        out = u;
        level += (Math.abs(wl) - level) * 0.003;
        if (--left === 0) {
          landed = 1;
          out = 0;
        }
      } else {
        level *= 0.9995;
        landed *= 0.9998;
      }
      b.out.L[i] = yl;
      b.out.R[i] = yr;
    }
  }

  return {
    process,
    reset,
    trigger(id) {
      if (id === "pull" && left === 0) pending = true;
    },
    meter(m) {
      m[0] = readyLen > 0 ? 1 : size ? made / size : 0;
      m[1] = left > 0 ? Math.max(1e-4, out) : pending ? 1e-5 : 0;
      m[2] = level;
      m[3] = beats;
      m[4] = landed;
    },
  };
}

const def: DspDef = {
  id: "undertow",
  name: "Undertow",
  params: [
    { id: "beats", label: "How far out", min: 1, max: 8, def: 4, scale: "int", tip: "Beats of swell before the downbeat." },
    { id: "depth", label: "Pull", min: 0, max: 1, def: 0.7, tip: "How much the music thins out in front of the wave." },
  ],
  triggers: [{ id: "pull", label: "Pull the sea back", tip: "The swell ends exactly on the next downbeat it fits before." }],
  meters: ["ready", "out", "level", "beats", "landed"],
  tailSec: 0.1,
  fair: false,
  create,
};
export default def;
