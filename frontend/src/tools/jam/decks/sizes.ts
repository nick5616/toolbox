/** Each deck's chosen loop and jump sizes, shared by the pads and the keys. */
import { create } from "zustand";

/** In beats: 1/4 beat to 16 bars. */
export const LOOP_SIZES = [0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];
export const JUMP_SIZES = [1, 4, 16, 32];

export const useDeckSizes = create(() => ({ a: { loopBeats: 4, jumpBeats: 4 }, b: { loopBeats: 4, jumpBeats: 4 } }));

export function sizeName(beats: number): string {
  if (beats < 1) return beats === 0.25 ? "¼ beat" : "½ beat";
  if (beats < 16) return beats === 1 ? "1 beat" : `${beats} beats`;
  return `${beats / 4} bars`;
}
