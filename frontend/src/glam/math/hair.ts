/**
 * Reference maths of glamhair's colour step (SPEC §5.4); the GLSL in glam/face/glsl.ts (`glamHair*`) is this line by
 * line. Hair keeps its luminance structure: the new colour changes hue and chroma, and lifts or lowers L only by a
 * capped amount that never reverses the order of two hair pixels' luminance.
 */
import { clamp, clamp01, fract, lch, mix, mix3, smoothstep, type Vec3 } from "./color";

export const HAIR_LIFT_CAP = 0.28;
export const HAIR_DARKEN_CAP = 0.3;

/**
 * The hair pixel (OKLab) moved towards `target` (OKLab): L by g·(Lt − L), capped; (a, b) towards the target's chroma
 * (scaled down on dark pixels so shadows stay shadows).
 */
export function hairLab(lab: Vec3, target: Vec3): Vec3 {
  const dl = target[0] - lab[0];
  // A constant fraction (lift 0.55, darken 0.5) so that L' is monotone in L (derivative 1 − g > 0, or 1 where capped).
  const g = dl > 0 ? 0.55 : 0.5;
  const L = lab[0] + clamp(g * dl, -HAIR_DARKEN_CAP, HAIR_LIFT_CAP);
  const cs = clamp01(0.4 + 0.8 * L);
  return [L, mix(lab[1], target[1] * cs, 0.9), mix(lab[2], target[2] * cs, 0.9)];
}

/** Position along the hair from the roots (0) to the ends (1), from the head-space height t (face heights above the face centre). */
export const hairU = (t: number): number => clamp01((0.62 - t) / 1.1);

/** Ombre: the colour at u. */
export const ombreTarget = (c1: Vec3, c2: Vec3, u: number): Vec3 => mix3(c1, c2, smoothstep(0, 1, u));

/** "roots": how much of the colour is applied at u (the roots keep the natural colour). */
export const rootsWeight = (u: number): number => smoothstep(0.1, 0.55, u);

/** Rainbow: hue by position in head space (x across the face widths, t height). */
export function rainbowTarget(x: number, t: number): Vec3 {
  return lch(0.78, 0.14, 360 * fract(0.5 + 1.3 * x + 0.45 * t));
}

/** Shine: a sheen band that lifts L and drains chroma a little; `band` 0..1 from the head-space position. */
export function hairShine(lab: Vec3, shine: number, band: number): Vec3 {
  const w = clamp01(shine) * clamp01(band);
  const L = lab[0] + w * 0.18 * (0.4 + 0.6 * smoothstep(0.45, 0.9, lab[0]));
  const d = 1 - 0.4 * w;
  return [L, lab[1] * d, lab[2] * d];
}

/** The sheen band across the head: a Gaussian in t around 0.3 face heights. */
export const shineBand = (t: number): number => Math.exp(-(((t - 0.3) / 0.14) ** 2));
