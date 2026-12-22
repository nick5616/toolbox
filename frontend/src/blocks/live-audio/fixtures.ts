/** Generated sounds and plans for tests and benches. Deterministic. */
import { mulberry32 } from "../dsp/lib/math";
import type { PcmBuffer, SoundClip, SoundInsert, SoundLane, SoundPlan } from "./types";

export function pcm(id: string, seconds: number, sampleRate: number, gen: (t: number, i: number, ch: number) => number, channels = 2): PcmBuffer {
  const frames = Math.round(seconds * sampleRate);
  const data = Array.from({ length: channels }, (_, ch) => {
    const d = new Int16Array(frames);
    for (let i = 0; i < frames; i++) d[i] = Math.max(-32768, Math.min(32767, Math.round(gen(i / sampleRate, i, ch) * 32768)));
    return d;
  });
  return { id, sampleRate, frames, channels: data };
}

/** A repeating hit, a tone and a bit of noise: something for effects to chew on. */
export function loopSound(id: string, seconds: number, sampleRate: number, seed: number, freq = 110): PcmBuffer {
  const rnd = mulberry32(seed);
  return pcm(id, seconds, sampleRate, (t) => {
    const beat = (t * 2) % 1;
    return 0.25 * Math.exp(-beat * 12) * Math.sin(2 * Math.PI * 55 * t) + 0.12 * Math.sin(2 * Math.PI * freq * t) + 0.05 * (rnd() * 2 - 1) * Math.exp(-((beat * 4) % 1) * 8);
  });
}

export const clip = (buffer: string, sec: number, over: Partial<SoundClip> = {}): SoundClip => ({
  id: `c-${buffer}`,
  buffer,
  atSec: 0,
  sec,
  inSec: 0,
  loopSec: 0,
  rate: 1,
  reverse: false,
  env: [],
  fadeIn: 0,
  fadeOut: 0,
  ...over,
});

export const insert = (id: string, device: string, params: Record<string, number> = {}, over: Partial<SoundInsert> = {}): SoundInsert => ({
  id,
  device,
  off: false,
  params,
  curves: {},
  aux: [],
  fromSec: 0,
  toSec: 0,
  seed: 1,
  ...over,
});

export const lane = (id: string, clips: SoundClip[], over: Partial<SoundLane> = {}): SoundLane => ({
  id,
  name: id,
  side: "",
  gainDb: 0,
  pan: 0,
  clips,
  inserts: [],
  duck: [],
  ...over,
});

export const plan = (lanes: SoundLane[], seconds: number, over: Partial<SoundPlan> = {}): SoundPlan => ({
  version: 1,
  sampleRate: 48000,
  seconds,
  tempoBpm: 120,
  buffers: lanes.flatMap((l) => l.clips.map((c) => ({ id: c.buffer, path: c.buffer }))),
  lanes,
  master: [],
  events: [],
  seed: 1,
  stems: false,
  mix: true,
  dry: false,
  chords: [],
  ...over,
});
