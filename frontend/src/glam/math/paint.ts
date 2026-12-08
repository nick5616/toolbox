/**
 * Reference maths of glampaint's finishes (SPEC §5.4); the GLSL in viz/post/glampaint.ts is this line by line.
 * Linear sRGB in and out. `art` is the design's straight (unpremultiplied) colour at the pixel and `a` its alpha.
 */
import { clamp01, hash21, mix, type Vec3, luma } from "./color";

/** matte: the colour over the skin, keeping a third of the skin's own shading. */
export function paintMatte(c: Vec3, art: Vec3, a: number, opacity: number): Vec3 {
  const shade = mix(1, Math.min(Math.max(luma(c) * 1.5, 0.5), 1.2), 0.35);
  const k = clamp01(a * opacity);
  return [mix(c[0], art[0] * shade, k), mix(c[1], art[1] * shade, k), mix(c[2], art[2] * shade, k)];
}

/** shimmer: seeded glints on the design (`cell` = the integer cell, `phase` 0..1 from motion time). */
export function shimmerGlint(cellX: number, cellY: number, seed: number, phase: number): number {
  const h = hash21(cellX + seed * 13.7, cellY + seed * 7.1);
  const on = h > 0.93 ? 1 : 0;
  return on * (0.5 + 0.5 * Math.sin(6.2831853 * (hash21(cellY, cellX + seed) + phase)));
}

/** glitter: a flake's brightness 0..1.6 (0 = no flake in this cell). */
export function glitterFlake(cellX: number, cellY: number, seed: number, phase: number): number {
  const h = hash21(cellX * 1.37 + seed * 3.1, cellY * 1.11 + seed * 5.3);
  if (h < 0.62) return 0;
  const twinkle = 0.5 + 0.5 * Math.sin(6.2831853 * (hash21(cellX + 9.1, cellY + seed) + phase));
  return (0.35 + 1.25 * twinkle) * ((h - 0.62) / 0.38 * 0.4 + 0.6);
}
