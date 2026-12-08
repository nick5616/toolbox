/**
 * Local warps (SPEC §5.3). Wave 0: the frozen signatures with identity bodies; W2 implements them.
 * compileGlam (W4) calls buildWarps for glamshape's payload and forwardPoints for every later pass.
 */
import type { Face, ShapeLayer, Warp } from "../types";

/** The ≤ 24 warps of one face for a shape layer (strengths already clamped: no folding). `aspect` = w / h. */
export function buildWarps(_face: Face, _shape: ShapeLayer, _aspect: number, _browLift: number): Warp[] {
  return [];
}

/**
 * Where points (x, y pairs in 0..1, y down; length 2n) end up after the warps, at time `tMs` (wobble). Returns a
 * new array.
 */
export function forwardPoints(pts: ArrayLike<number>, _warps: readonly Warp[], _aspect: number, _tMs = 0): Float32Array {
  return Float32Array.from(pts);
}
