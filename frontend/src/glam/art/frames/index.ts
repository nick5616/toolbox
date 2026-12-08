/** Every frame (≥ 12; SPEC §5.5). Owned by W3. */
import type { FrameArt } from "../types";
import { polaroid } from "./polaroid";

export const FRAMES: readonly FrameArt[] = [polaroid];

const byId = new Map(FRAMES.map((f) => [f.id, f]));
export function frameArt(id: string): FrameArt | undefined {
  return byId.get(id);
}
