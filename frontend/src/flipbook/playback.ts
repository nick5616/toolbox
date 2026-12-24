/**
 * Flipbook playback (Phase 22 SPEC §5.3). The clock is `AudioContext` time;
 * time maps to a frame through `timing.ts`; cues and music are scheduled
 * 200 ms ahead and re-scheduled on seek, loop and update. Lanes are
 * monophonic: a cue cuts the previous cue on its lane.
 *
 * Positions are kept "unrolled" (they keep counting across loops); the frame
 * is `frameAtMs(position mod length)`. A frame that isn't decoded yet is the
 * UI's problem: the player only reports index changes, so the UI keeps showing
 * the previous picture until its own decode is ready.
 */
import { speakers } from "@/lib/volume";
import type { Player, SoundSource } from "./api";
import { frameAtMs, frameStartsMs, totalMs } from "./timing";
import { SOUND_LANES, type FlipCue, type FlipDoc } from "./types";

export const LOOKAHEAD_MS = 200;

/** The part of an AudioContext the player uses (a fake implements it in tests). */
export type PlayerContext = Pick<AudioContext, "currentTime" | "destination" | "createBufferSource" | "createGain"> & {
  state?: AudioContextState;
  resume?(): Promise<void>;
};

export interface PlayerOptions {
  ctx?: AudioContext;
  /** Injected for tests; default `requestAnimationFrame`. */
  raf?: (cb: () => void) => number;
  caf?: (id: number) => void;
}

export interface PlayerExt extends Player {
  /** Called when playback stops by itself (the end of a non-looping play). */
  onStop(fn: () => void): () => void;
  /** The frame showing now. */
  readonly frame: number;
}

interface Slot {
  lane: number;
  /** Context time the sound starts. */
  startsAt: number;
  source: AudioBufferSourceNode | null;
  node: GainNode | null;
  stopAt: number | null;
  dead: boolean;
}

const dbToGain = (db: number): number => Math.pow(10, db / 20);

function stopSource(s: AudioBufferSourceNode | null, when?: number): void {
  if (!s) return;
  try {
    s.stop(when);
  } catch {
    /* already stopped or never started */
  }
}

export function createPlayer(doc0: FlipDoc, sounds: SoundSource, opts: PlayerOptions = {}): PlayerExt {
  let doc = doc0;
  let ctx: PlayerContext | null = (opts.ctx as PlayerContext | undefined) ?? null;
  const raf = opts.raf ?? ((cb: () => void) => requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id: number) => cancelAnimationFrame(id));
  const frameFns = new Set<(i: number) => void>();
  const stopFns = new Set<() => void>();

  let playing = false;
  let disposed = false;
  let rafId: number | null = null;
  let t0 = 0; // context time at the anchor
  let startMs = 0; // unrolled position at the anchor
  let scheduledUntil = 0; // unrolled ms
  let cursor = 0; // displayed frame
  let emitted = -1;
  let laneMuted: boolean[] = new Array<boolean>(SOUND_LANES).fill(false);
  let allMuted = false;

  const slots = new Set<Slot>();
  const lanes: (Slot | null)[] = new Array<Slot | null>(SOUND_LANES).fill(null);
  let music: { slot: Slot; gain: GainNode | null } | null = null;

  const holds = (): number[] => doc.frames.map((f) => f.hold);
  const length = (): number => totalMs(holds(), doc.fps);
  const getCtx = (): PlayerContext => {
    if (!ctx) ctx = new AudioContext() as PlayerContext;
    return ctx;
  };
  const position = (): number => startMs + (getCtx().currentTime - t0) * 1000;
  const ctxTime = (ms: number): number => t0 + (ms - startMs) / 1000;
  const clampFrame = (f: number): number => Math.max(0, Math.min(doc.frames.length - 1, Math.floor(f)));

  function frameFor(posMs: number): number {
    const total = length();
    const ms = doc.loop && total > 0 ? posMs % total : Math.min(posMs, total);
    return frameAtMs(holds(), doc.fps, Math.floor(ms));
  }

  function emit(i: number): void {
    cursor = i;
    if (i === emitted) return;
    emitted = i;
    for (const fn of [...frameFns]) fn(i);
  }

  function kill(s: Slot): void {
    s.dead = true;
    stopSource(s.source);
    try {
      s.source?.disconnect();
      s.node?.disconnect();
    } catch {
      /* ignore */
    }
    slots.delete(s);
    if (s.lane >= 0 && lanes[s.lane] === s) lanes[s.lane] = null;
  }

  /** Cancels sounds that haven't started (or all of them). */
  function cancelSounds(all: boolean): void {
    const now = ctx ? ctx.currentTime : 0;
    for (const s of [...slots]) {
      if (s.lane < 0) continue; // the music has its own lifecycle
      if (all || s.startsAt > now) kill(s);
    }
  }

  function stopMusic(): void {
    if (!music) return;
    kill(music.slot);
    music = null;
  }

  function musicGainValue(): number {
    return allMuted || !doc.music ? 0 : dbToGain(doc.music.gain);
  }

  function startMusic(): void {
    const m = doc.music;
    if (!m) return;
    const c = getCtx();
    const slot: Slot = { lane: -1, startsAt: c.currentTime, source: null, node: null, stopAt: null, dead: false };
    slots.add(slot);
    music = { slot, gain: null };
    void sounds.music().then((buf) => {
      if (!buf || slot.dead || !playing) return;
      const now = c.currentTime;
      const offset = (m.offsetMs + Math.max(0, position())) / 1000;
      if (offset >= buf.duration) return;
      const src = c.createBufferSource();
      src.buffer = buf;
      const node = c.createGain();
      node.gain.value = musicGainValue();
      src.connect(node);
      node.connect(speakers(c));
      slot.source = src;
      slot.node = node;
      if (music) music.gain = node;
      src.start(now, offset);
      if (!doc.loop) stopSource(src, ctxTime(length()));
    });
  }

  function scheduleCue(tMs: number, cue: FlipCue): void {
    const c = getCtx();
    const lane = cue.lane;
    const when = ctxTime(tMs);
    const slot: Slot = { lane, startsAt: when, source: null, node: null, stopAt: null, dead: false };
    const prev = lanes[lane];
    if (prev && !prev.dead) {
      prev.stopAt = Math.max(when, c.currentTime);
      stopSource(prev.source, prev.stopAt);
    }
    lanes[lane] = slot;
    slots.add(slot);
    void sounds.sound(cue.sound).then((buf) => {
      if (!buf || slot.dead || !playing) return;
      const now = c.currentTime;
      let at = slot.startsAt;
      let offset = 0;
      if (at < now) {
        offset = now - at;
        at = now;
        if (offset >= buf.duration) return;
      }
      if (slot.stopAt !== null && slot.stopAt <= at) return;
      const src = c.createBufferSource();
      src.buffer = buf;
      const node = c.createGain();
      node.gain.value = dbToGain(cue.gain);
      src.connect(node);
      node.connect(speakers(c));
      slot.source = src;
      slot.node = node;
      src.start(at, offset);
      if (slot.stopAt !== null) stopSource(src, slot.stopAt);
    });
  }

  /** Schedules every cue starting in [scheduledUntil, horizon). */
  function schedule(horizonMs: number): void {
    const total = length();
    if (total <= 0) {
      scheduledUntil = horizonMs;
      return;
    }
    const starts = frameStartsMs(holds(), doc.fps);
    const index = new Map(doc.frames.map((f, i) => [f.id, i] as const));
    const firstLoop = doc.loop ? Math.floor(scheduledUntil / total) : 0;
    const lastLoop = doc.loop ? Math.floor(horizonMs / total) : 0;
    const events: { t: number; cue: FlipCue }[] = [];
    for (let l = firstLoop; l <= lastLoop; l++) {
      for (const cue of doc.cues) {
        const fi = index.get(cue.frame);
        const s = fi === undefined ? undefined : starts[fi];
        if (s === undefined || cue.lane < 0 || cue.lane >= SOUND_LANES) continue;
        const t = s + l * total;
        if (t < scheduledUntil || t >= horizonMs) continue;
        if (!doc.loop && t >= total) continue;
        events.push({ t, cue });
      }
    }
    events.sort((a, b) => a.t - b.t || a.cue.lane - b.cue.lane);
    for (const e of events) {
      if (allMuted || laneMuted[e.cue.lane]) continue;
      scheduleCue(e.t, e.cue);
    }
    scheduledUntil = Math.max(scheduledUntil, horizonMs);
  }

  function endPlayback(byItself: boolean): void {
    playing = false;
    if (rafId !== null) caf(rafId);
    rafId = null;
    cancelSounds(true);
    stopMusic();
    if (byItself) for (const fn of [...stopFns]) fn();
  }

  function tick(): void {
    rafId = null;
    if (!playing || disposed) return;
    const p = position();
    if (!doc.loop && p >= length()) {
      emit(clampFrame(doc.frames.length - 1));
      endPlayback(true);
      return;
    }
    emit(frameFor(p));
    schedule(p + LOOKAHEAD_MS);
    rafId = raf(tick);
  }

  function begin(fromMs: number): void {
    const c = getCtx();
    if (c.state === "suspended") void c.resume?.();
    cancelSounds(true);
    stopMusic();
    t0 = c.currentTime;
    startMs = fromMs;
    scheduledUntil = fromMs;
    playing = true;
    startMusic();
    emit(frameFor(fromMs));
    schedule(fromMs + LOOKAHEAD_MS);
    if (rafId !== null) caf(rafId);
    rafId = raf(tick);
  }

  const startOf = (frame: number): number => frameStartsMs(holds(), doc.fps)[clampFrame(frame)] ?? 0;

  return {
    get playing() {
      return playing;
    },
    get frame() {
      return cursor;
    },
    play(fromFrame) {
      if (disposed || doc.frames.length === 0) return;
      begin(startOf(fromFrame));
    },
    stop() {
      if (!playing) return;
      endPlayback(false);
    },
    seek(frame) {
      if (disposed || doc.frames.length === 0) return;
      const f = clampFrame(frame);
      if (playing) begin(startOf(f));
      else emit(f);
    },
    onFrame(fn) {
      frameFns.add(fn);
      return () => frameFns.delete(fn);
    },
    onStop(fn) {
      stopFns.add(fn);
      return () => stopFns.delete(fn);
    },
    update(next) {
      const prevMusic = doc.music;
      doc = next;
      if (disposed) return;
      if (doc.frames.length === 0) {
        if (playing) endPlayback(false);
        return;
      }
      cursor = Math.min(cursor, doc.frames.length - 1);
      if (!playing) return;
      const c = getCtx();
      const p = position();
      if (!doc.loop && p >= length()) {
        emit(clampFrame(doc.frames.length - 1));
        endPlayback(true);
        return;
      }
      cancelSounds(false); // sounds already sounding finish
      t0 = c.currentTime;
      startMs = p;
      scheduledUntil = p + 0.001; // cues at p have already played
      const same = prevMusic && doc.music && prevMusic.file === doc.music.file && prevMusic.offsetMs === doc.music.offsetMs;
      if (!same) {
        stopMusic();
        startMusic();
      } else if (music?.gain) {
        music.gain.gain.value = musicGainValue();
      }
      emit(frameFor(p));
      schedule(p + LOOKAHEAD_MS);
    },
    setMuted(ls, all) {
      laneMuted = Array.from({ length: SOUND_LANES }, (_, i) => ls[i] === true);
      allMuted = all;
      for (const s of [...slots]) {
        if (s.lane >= 0 && (allMuted || laneMuted[s.lane])) kill(s);
      }
      if (music?.gain) music.gain.gain.value = musicGainValue();
    },
    dispose() {
      if (disposed) return;
      if (playing) endPlayback(false);
      disposed = true;
      frameFns.clear();
      stopFns.clear();
    },
  };
}
