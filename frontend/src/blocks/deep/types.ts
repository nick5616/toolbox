/**
 * The Deep End's pictures. A scene is the instrument's only face: touched
 * directly, no knob, everything on it drawn from the sound (the device's
 * meters and the parts' levels) or from where the controls sit. It knows
 * nothing about Jam: its host hands it controls by their short names.
 */
export interface DeepPart {
  index: number;
  name: string;
  role: string;
  /** Its light on the stage. */
  color: string;
  /** How loud it is now, 0..1-ish. */
  level: number;
}

export interface DeepFrame {
  /** Seconds, running while the page is (stands still with reduced motion). */
  t: number;
  dt: number;
  playing: boolean;
  beat: number;
  bpm: number;
  parts: DeepPart[];
  /** The device's meters: on the whole board, or on one channel's copy. */
  meters(part?: number): Float32Array | null;
  master: number;
}

export interface DeepHost {
  /** A control's real value now, waiting ones counted. */
  get(control: string): number;
  set(control: string, value: number): void;
  fire(trigger: string): void;
  seed: number;
}

export type PointerKind = "down" | "move" | "up" | "hover";

export interface DeepScene {
  /** Draw on a canvas of `w` × `h` CSS pixels (the context is already scaled). */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, f: DeepFrame): void;
  /** Coordinates in CSS pixels. true = something is under the hand. */
  pointer(kind: PointerKind, x: number, y: number, f: DeepFrame): boolean;
  /** Keys while the picture has focus; `down` false is the release. */
  key(key: string, down: boolean, f: DeepFrame): boolean;
  /** One honest line about what is happening to the sound. */
  say(f: DeepFrame): string;
}

export type MakeScene = (host: DeepHost) => DeepScene;
