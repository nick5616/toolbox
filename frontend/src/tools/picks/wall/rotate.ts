import type { CSSProperties } from "react";

/**
 * The style that turns an `<img>` filling a `w` × `h` box by `rot` degrees clockwise (0, 90, 180, 270), so the turned
 * picture fills the box exactly. A quarter turn swaps the image's own width and height, centred in the box.
 */
export function rotStyle(rot: number, w: number, h: number): CSSProperties | undefined {
  if (rot === 180) return { transform: "rotate(180deg)" };
  if (rot !== 90 && rot !== 270) return undefined;
  return { position: "absolute", width: h, height: w, maxWidth: "none", left: (w - h) / 2, top: (h - w) / 2, transform: `rotate(${rot}deg)` };
}
