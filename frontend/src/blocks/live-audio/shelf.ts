/** The audio thread's (and render worker's) copy of the sounds: pieces as they arrive and go. */
import { PIECE_FRAMES, type PcmBuffer, type SoundPlan } from "./types";

export type ToShelf =
  | { t: "open"; path: string; frames: number; nch: number; hop: number }
  | { t: "piece"; path: string; k: number; data: Int16Array }
  | { t: "drop"; path: string; k: number };

export class Shelf {
  private readonly byPath = new Map<string, PcmBuffer>();

  /** The buffer for a file; a stand-in until it is opened. */
  buffer(path: string): PcmBuffer {
    let b = this.byPath.get(path);
    if (!b) this.byPath.set(path, (b = { id: path, sampleRate: 48000, frames: 1e12, channels: [], pieces: [], hop: PIECE_FRAMES, nch: 2 }));
    return b;
  }

  /** The plan's buffers by their ids, as BoardCore takes them. */
  forPlan(plan: SoundPlan): Map<string, PcmBuffer> {
    return new Map(plan.buffers.map((b) => [b.id, this.buffer(b.path)]));
  }

  /** Returns the buffer a piece was taken from, so readers can let go of it. */
  take(m: ToShelf): PcmBuffer | null {
    const b = this.buffer(m.path);
    if (m.t === "open") {
      b.frames = m.frames;
      b.nch = m.nch;
      b.hop = m.hop;
    } else if (m.t === "piece") b.pieces![m.k] = m.data;
    else {
      delete b.pieces![m.k];
      return b;
    }
    return null;
  }
}
