/** Where bars fall on screen, and the few sums the scroll's gestures need. */
import type { View } from "../store";

export const xOfBar = (v: View, width: number, bar: number): number => ((bar - v.from) / (v.to - v.from)) * width;
export const barOfX = (v: View, width: number, x: number): number => v.from + (x / Math.max(1, width)) * (v.to - v.from);

export const MIN_SPAN = 8;

/** Zooms keeping the bar under the pointer where it is. */
export function zoomView(v: View, bar: number, factor: number, bars: number): View {
  const max = Math.max(bars, 32) + 1;
  const span = Math.max(MIN_SPAN, Math.min(max, (v.to - v.from) * factor));
  const t = (bar - v.from) / (v.to - v.from);
  return clampView({ from: bar - t * span, to: bar - t * span + span }, bars);
}

export function clampView(v: View, bars: number): View {
  const span = v.to - v.from;
  const end = Math.max(bars, 32) + 0.5;
  if (span >= end + 0.5) return { from: -0.5, to: end };
  const from = Math.max(-0.5, Math.min(end - span, v.from));
  return { from, to: from + span };
}

export const wholeView = (bars: number): View => ({ from: -0.5, to: bars + 0.5 });

/** The Scene zoom: 8 to 32 bars around a place. */
export const sceneView = (bar: number, bars: number, span = 24): View => clampView({ from: bar - span * 0.35, to: bar - span * 0.35 + span }, bars);

/** 0 at the water line, 1 near the top of the silk. */
export const heightOfY = (y: number, h: number): number => Math.max(0, Math.min(1, (h * 0.8 - y) / (h * 0.7)));
