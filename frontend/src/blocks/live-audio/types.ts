/**
 * The live-audio contract (Phase 29, docs/specs/phase-29-build.md). FROZEN.
 *
 * There is ONE mixer, BoardCore (`core.ts`): plain TypeScript, no DOM, no Web
 * Audio nodes. It runs in an AudioWorklet for playing live and in a Worker for
 * rendering, so a render is sample for sample what was heard. Everything it
 * does is a function of (plan, events, seed): no Math.random, Date or
 * performance.now anywhere in `core.ts` or `blocks/dsp/`.
 *
 * SoundPlan and friends mirror core/arrange/sound.go: change both.
 */

export const SOUND_PLAN_VERSION = 1;

export interface SoundPoint { sec: number; v: number }
export interface SoundChord { sec: number; notes: number[] }
export interface SoundBuffer { id: string; path: string }

export interface SoundClip {
  id: string;
  buffer: string;
  atSec: number;
  sec: number;
  inSec: number;
  /** > 0 repeats [inSec, inSec + loopSec). */
  loopSec: number;
  rate: number;
  reverse: boolean;
  /** Linear gain over the clip; empty = 1. */
  env: SoundPoint[];
  /** Equal-power, seconds. */
  fadeIn: number;
  fadeOut: number;
}

export interface SoundInsert {
  id: string;
  /** A device in blocks/dsp. */
  device: string;
  off: boolean;
  /** Real values by parameter id; missing = default. */
  params: Record<string, number>;
  /** Real values over timeline seconds. */
  curves: Record<string, SoundPoint[]>;
  /** Lanes the device also hears. */
  aux: string[];
  fromSec: number;
  toSec: number;
  seed: number;
}

export interface SoundDuck { key: string; db: number; loHz: number; hiHz: number }

export interface SoundLane {
  id: string;
  name: string;
  side: string;
  gainDb: number;
  pan: number;
  clips: SoundClip[];
  inserts: SoundInsert[];
  duck: SoundDuck[];
  /** Seconds every off slice comes late (0 or absent = straight), and a slice's length. */
  swing?: number;
  swingSlice?: number;
}

export interface SoundEvent {
  sec: number;
  target: string;
  /** See core/arrange/sound.go SoundEvent.Control. */
  control: string;
  value: number;
  glide: number;
}

export interface SoundPlan {
  version: number;
  sampleRate: number;
  seconds: number;
  tempoBpm: number;
  buffers: SoundBuffer[];
  lanes: SoundLane[];
  master: SoundInsert[];
  events: SoundEvent[];
  seed: number;
  stems: boolean;
  mix: boolean;
  dry: boolean;
  chords: SoundChord[];
}

/** Decoded audio as the core reads it: 16-bit, so eight long stems fit in memory. */
export interface PcmBuffer {
  id: string;
  sampleRate: number;
  frames: number;
  /** One or two channels. */
  channels: Int16Array[];
}

// ---------- devices (blocks/dsp/<id>/dsp.ts, each a default export) ----------

export interface ParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  def: number;
  /** "lin" (default), "log" for frequencies and times, "int", "toggle", "choice". */
  scale?: "lin" | "log" | "int" | "toggle" | "choice";
  choices?: string[];
  unit?: string;
  /** One honest line about what it does to the audio. */
  tip?: string;
}

export interface TriggerDef { id: string; label: string; tip?: string }

export interface DspContext { sampleRate: number; seed: number }

export interface StereoBlock { L: Float32Array; R: Float32Array }

/** One call: up to 128 frames. Buffers are reused; never keep a reference. */
export interface DspBlock {
  n: number;
  in: StereoBlock;
  out: StereoBlock;
  /** Post-strip sound of the insert's `aux` lanes. */
  aux: readonly StereoBlock[];
  /** Smoothed real values, in the def's parameter order. */
  p: Float32Array;
  /** Timeline position at the block's first frame. */
  sec: number;
  beat: number;
  bpm: number;
  playing: boolean;
  /** MIDI notes of the harmony now; empty = unknown. */
  chord: readonly number[];
}

export interface DspDevice {
  /** Write out completely (do not add). Must be allocation-free. */
  process(b: DspBlock): void;
  /** A trigger, already placed at the block's start; `value` 0..1. */
  trigger?(id: string, value: number): void;
  /** Forget all sound (after a seek, on stop, before a render). */
  reset(): void;
  /** Numbers for the picture, written ≈ 60 times a second. */
  meter?(out: Float32Array): void;
}

export interface DspDef {
  id: string;
  name: string;
  params: ParamDef[];
  triggers?: TriggerDef[];
  /** Length and names of meter(): what the true picture is drawn from. */
  meters?: string[];
  /** Longest ring-out, in seconds: renders run on for this long. */
  tailSec: number;
  /** false: the core doesn't hold its loudness near the dry sound (default true for effects). */
  fair?: boolean;
  create(ctx: DspContext): DspDevice;
}

// ---------- the live engine (main thread) ----------

/** A control change as it was heard: `sec` is the exact timeline time. */
export interface LoggedEvent extends SoundEvent {
  /** Seconds since play first started in this session (never jumps, unlike `sec`). */
  session: number;
  /** Sample frame since the session started. */
  frame: number;
}

export interface Levels { rms: number; peak: number; low: number; mid: number; high: number }

export interface LiveState {
  playing: boolean;
  /** Timeline seconds, latency-compensated for pictures. */
  sec: number;
  beat: number;
  bpm: number;
  /** Seconds from a control change to the speakers, measured. */
  latency: number;
  /** Share of the audio thread's time in use, 0..1. */
  load: number;
}

export interface CaptureSink {
  /** Interleaved stereo float32, in order. */
  data(frames: Float32Array): void;
  end(): void;
}

export interface LiveEngine {
  /**
   * Decodes (or takes from cache) and hands over every buffer of the plan. With
   * `soon` it is done once the sounds heard just after that second are in; the
   * rest are read while it plays, whatever comes next first.
   */
  load(plan: SoundPlan, urlFor: (path: string) => Promise<string>, signal?: AbortSignal, soon?: number): Promise<void>;
  /** Replaces lanes, clips, inserts and curves without stopping. Kept insert ids keep their state. An update overtaken by a newer one is dropped. */
  update(plan: SoundPlan, soon?: number): Promise<void>;
  play(fromSec?: number): Promise<void>;
  stop(): void;
  seek(sec: number): void;
  /** A control change now (glide defaults to 10 ms). Returns the logged event. */
  set(target: string, control: string, value: number, glide?: number): void;
  /** At an exact timeline time (snapped jumps, mutes, releases). */
  setAt(sec: number, target: string, control: string, value: number, glide?: number): void;
  state(): LiveState;
  /** Post-fader levels of a lane, side or "master". */
  levels(id: string): Levels;
  /** The device's meter() numbers (null until it ran). */
  meters(insertId: string): Float32Array | null;
  /** The last `seconds` (≤ 20) of a target's envelope, newest last, 60 points a second. */
  history(id: string, seconds: number): Float32Array;
  onLog(cb: (e: LoggedEvent) => void): () => void;
  /** Everything after the limiter. */
  capture(sink: CaptureSink): () => void;
  onState(cb: (s: LiveState) => void): () => void;
  dispose(): Promise<void>;
}

/** Renders a plan with the same core. Channels are float32, tails included. */
export interface SoundRender {
  sampleRate: number;
  frames: number;
  mix?: [Float32Array, Float32Array];
  stems: Record<string, [Float32Array, Float32Array]>;
}
