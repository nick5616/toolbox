/** Main thread ↔ audio thread and render worker. */
import type { ToShelf } from "./shelf";
import type { Wanted } from "./store";
import type { LoggedEvent, SoundPlan } from "./types";

export type ToWorklet =
  | ToShelf
  | { t: "cue"; points: Array<{ sec: number; side?: string }> }
  | { t: "plan"; plan: SoundPlan; fresh: boolean }
  | { t: "play"; from?: number }
  | { t: "stop" }
  | { t: "seek"; sec: number }
  | { t: "set"; target: string; control: string; value: number; glide?: number }
  | { t: "setAt"; sec: number; target: string; control: string; value: number; glide?: number }
  | { t: "capture"; id: number; on: boolean }
  | { t: "ping"; time: number }
  | { t: "dispose" };

export type FromWorklet =
  | {
      t: "report";
      /** Context frame after the block this describes. */
      at: number;
      ids: string[];
      levels: Float32Array;
      meters: Array<[string, Float32Array]>;
      sec: number;
      bpm: number;
      beat: number;
      playing: boolean;
      load: number;
      missing: number;
    }
  | { t: "wants"; list: Wanted[] }
  | { t: "log"; e: LoggedEvent }
  | { t: "capture"; id: number; frames: Float32Array }
  | { t: "captureEnd"; id: number }
  | { t: "pong"; time: number; frame: number }
  | { t: "error"; message: string };

export type ToRender =
  | ToShelf
  | { t: "render"; plan: SoundPlan; safety: boolean }
  | { t: "stream"; plan: SoundPlan }
  /** What was needed has been sent. */
  | { t: "got" }
  | { t: "ack"; bytes: number }
  | { t: "cancel" };

export type FromRender =
  | { t: "progress"; fraction: number }
  | { t: "need"; list: Wanted[] }
  | { t: "done"; sampleRate: number; frames: number; mix?: [Float32Array, Float32Array]; stems: Record<string, [Float32Array, Float32Array]> }
  | { t: "chunk"; output: number; data: ArrayBuffer }
  /** So many bytes of nothing: most lanes of a long piece rest most of the time. */
  | { t: "rest"; output: number; bytes: number }
  | { t: "streamed"; frames: number; peak: number }
  | { t: "error"; message: string; detail: string };
