/**
 * Playable pictures (Phase 29). FROZEN. A scene is the main control of an
 * effect: touching it turns knobs, turning a knob moves it, and everything it
 * shows comes from the sound (SceneFrame), never from a loop of its own.
 * Used by Cabinet, Jam's stage and the effect strips in Horizon and Overprint.
 */
import type * as React from "react";
import type { DspDef, Levels } from "../live-audio/types";

export interface SceneHost {
  /** A knob's real value now. */
  get(param: string): number;
  /** Turn a knob from the picture. `phase` lets hosts group a gesture into one undo and one move. */
  set(param: string, value: number, phase: "start" | "move" | "end"): void;
  trigger(id: string, value?: number): void;
  /** Pictures stay, movement stops. */
  reducedMotion: boolean;
  /** The seed the sound runs from: use it for the picture's fixed irregularities. */
  seed: number;
}

export interface SceneFrame {
  /** Sound time in seconds; stands still when nothing plays. */
  t: number;
  dt: number;
  playing: boolean;
  beat: number;
  bpm: number;
  /** The dry sound going in and what comes out. */
  in: Levels;
  out: Levels;
  /** The device's meter() numbers, named by DspDef.meters. */
  meters: Float32Array;
  /** The input's envelope `secondsAgo` (≤ 20): band "rms" | "low" | "mid" | "high". */
  ago(band: "rms" | "low" | "mid" | "high", secondsAgo: number): number;
}

export interface ScenePointer {
  kind: "down" | "move" | "up" | "hover" | "wheel";
  /** 0..1 across the canvas. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  pressure: number;
  shift: boolean;
  wheel: number;
}

export interface Scene {
  frame(f: SceneFrame): void;
  resize(width: number, height: number, dpr: number): void;
  /** true = taken (the cursor grabs it). */
  pointer(e: ScenePointer): boolean;
  /** Arrow keys and Enter on the focused picture. */
  key?(key: string, shift: boolean): boolean;
  dispose(): void;
}

export interface Preset {
  /** Named like a place or an event. */
  id: string;
  name: string;
  params: Record<string, number>;
  seed?: number;
}

export interface EffectDef {
  id: string;
  name: string;
  /** What it is, in one dry line. */
  line: string;
  dsp: DspDef;
  presets: Preset[];
  /** The one big button: a trigger or a short gesture on the knobs. */
  big: { label: string; tip: string; press(host: SceneHost): void; release?(host: SceneHost): void };
  /** Random settings that still sound like something (a pure function of the seed). */
  surprise(seed: number): Record<string, number>;
  /** Scoped colours of this effect's own knobs and frame. */
  skin: Record<`--${string}`, string>;
  /** This effect's own knob ("" values fall back to the plain one). */
  Knob?: React.ComponentType<EffectKnobProps>;
  loadScene(): Promise<(canvas: HTMLCanvasElement, host: SceneHost) => Scene>;
}

export interface EffectKnobProps {
  label: string;
  /** 0..1 of the range. */
  value: number;
  text: string;
  onChange(v: number, phase: "start" | "move" | "end"): void;
  tip?: string;
}
