/**
 * Onion skin and guide helpers shared by the compositors and the Desk (SPEC
 * §3, §2.4): which neighbours to ghost, how strongly, and in what colour. Desk
 * only, never part of the exact composite rule.
 *
 * The math mirrors `compositeDesk` in `cpu.ts`: the nearest ghost shows at the
 * view's opacity and farther ones fade as `opacity / distance`; a tinted ghost
 * mixes its ink 60/40 with the before (warm) or after (cool) tint; a ghost's
 * photo shows at half that strength.
 */
import type { FlipView } from "../types";
import { onionAlpha, parseHex, DEFAULT_ONION_TINTS, type OnionTints } from "./cpu";

export { DEFAULT_ONION_TINTS, onionAlpha };
export type { OnionTints };

export type OnionSettings = FlipView["onion"];

export interface Neighbour {
  /** Index into the document's frames. */
  index: number;
  side: "before" | "after";
  /** 1 = the nearest frame. */
  distance: number;
}

/**
 * The frames to ghost around `current`: up to `before` earlier and `after`
 * later ones, nearest first. With `loop` the neighbours wrap around the end
 * (a looping animation's previous frame of frame 0 is its last), without
 * duplicates and never the current frame itself.
 */
export function onionNeighbours(frameCount: number, current: number, before: number, after: number, loop = false): Neighbour[] {
  const out: Neighbour[] = [];
  if (frameCount < 2 || current < 0 || current >= frameCount) return out;
  const seen = new Set<number>([current]);
  const add = (raw: number, side: "before" | "after", distance: number): void => {
    let i = raw;
    if (loop) i = ((raw % frameCount) + frameCount) % frameCount;
    else if (i < 0 || i >= frameCount) return;
    if (seen.has(i)) return;
    seen.add(i);
    out.push({ index: i, side, distance });
  };
  for (let d = 1; d <= before; d++) add(current - d, "before", d);
  for (let d = 1; d <= after; d++) add(current + d, "after", d);
  return out;
}

export interface GhostStyle {
  /** 0..1 strength of the ghost's ink. */
  alpha: number;
  /** Strength of the ghost's photo (half the ink's). */
  photoAlpha: number;
  /** Tint colour 0..1 per channel, or null for untinted. */
  tint: [number, number, number] | null;
}

/** How to draw one ghost (what the GL shader takes as uniforms). */
export function ghostStyle(side: "before" | "after", distance: number, opacity: number, tint: boolean, tints: OnionTints = DEFAULT_ONION_TINTS): GhostStyle {
  const alpha = onionAlpha(opacity, distance);
  let t: [number, number, number] | null = null;
  if (tint) {
    const [r, g, b] = parseHex(side === "before" ? tints.before : tints.after);
    t = [r / 255, g / 255, b / 255];
  }
  return { alpha, photoAlpha: alpha * 0.5, tint: t };
}

/** Whether an onion setting shows anything at all. */
export function onionActive(o: OnionSettings): boolean {
  return (o.before > 0 || o.after > 0) && o.opacity > 0;
}
