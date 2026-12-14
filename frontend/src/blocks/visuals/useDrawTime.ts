import { useRef } from "react";
import { useAppWindow } from "@/desktop/window/context";

/**
 * The time to hand a canvas that redraws when its time changes (Phase 28 §4.8):
 * while the window can't be seen (minimised, asleep, covered by a maximised or
 * full-screen window) it stays at the time last drawn, so nothing is drawn;
 * the moment the window shows again it follows `timeMs` and the canvas catches
 * up. Playback (audio, the clock) is never touched, only the drawing.
 */
export function useDrawTime(timeMs: number): number {
  const visible = useAppWindow()?.visible !== false;
  const last = useRef(timeMs);
  if (visible) last.current = timeMs;
  return visible ? timeMs : last.current;
}
