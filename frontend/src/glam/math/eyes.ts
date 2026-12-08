/**
 * Reference maths of glameyes' colour steps (SPEC §5.4); the GLSL in glam/face/glsl.ts is this line by line.
 * The iris keeps the eye's own light and shade (texture, limbal ring, catchlights); the whites only get lighter and
 * less red, and only where they already are light (never the lashes' shadow).
 */
import { clamp, clamp01, mix, smoothstep, type Vec3 } from "./color";

/** Normalised distance from the iris centre where the pupil ends (0..1 of the iris radius). */
export const PUPIL_R = 0.4;

/** Iris recolour `tint`: L moves a little (capped), (a, b) go to the target's chroma (less on dark pixels). */
export function irisTint(lab: Vec3, target: Vec3, k: number): Vec3 {
  const kk = clamp01(k);
  const L = lab[0] + clamp((target[0] - lab[0]) * 0.35, -0.12, 0.2) * kk;
  const cs = clamp01(0.45 + 0.9 * L);
  return [L, mix(lab[1], target[1] * cs, 0.85 * kk), mix(lab[2], target[2] * cs, 0.85 * kk)];
}

/** Iris `solid`: mostly the colour, 30 % of the eye's own light and shade. */
export function irisSolid(lab: Vec3, target: Vec3, k: number): Vec3 {
  const kk = clamp01(k);
  return [mix(lab[0], target[0], 0.7 * kk), mix(lab[1], target[1], kk), mix(lab[2], target[2], kk)];
}

/** `ring`: 0 = the inner colour, 1 = the outer, by the normalised distance from the centre. */
export const ringMix = (d: number): number => smoothstep(0.5, 0.7, d);

/** The weight of the pupil's own darkness kept: 1 inside the pupil, 0 outside (so a recolour never paints the pupil). */
export const pupilKeep = (d: number): number => 1 - smoothstep(PUPIL_R - 0.05, PUPIL_R + 0.05, d);

/** Whites: lighter and less red; `w` = whites mask. brighten 0..0.5. */
export function whitesLab(lab: Vec3, brighten: number, w: number): Vec3 {
  const g = clamp01(brighten * 2) * clamp01(w) * smoothstep(0.35, 0.7, lab[0]);
  return [lab[0] + (1 - lab[0]) * 0.45 * g, lab[1] * (1 - 0.6 * g), lab[2] * (1 - 0.3 * g)];
}
