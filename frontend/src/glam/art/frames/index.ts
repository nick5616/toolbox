/** Every frame (14; SPEC §5.5), in the order of `FRAME_IDS`. Owned by W3. */
import type { FrameArt } from "../types";
import { dateStamp, filmStrip, magazine, polaroid, postcard, scrapbook, tradingCard } from "./classic";
import { chromeBubble, heartVignette, knit, pixel, sparkleBorder, stickerBorder, y2kWindow } from "./fun";

export const FRAMES: readonly FrameArt[] = [
  polaroid, filmStrip, scrapbook, heartVignette, y2kWindow, chromeBubble, tradingCard, magazine, postcard, dateStamp,
  stickerBorder, knit, pixel, sparkleBorder,
];

const byId = new Map(FRAMES.map((f) => [f.id, f]));
export function frameArt(id: string): FrameArt | undefined {
  return byId.get(id);
}
