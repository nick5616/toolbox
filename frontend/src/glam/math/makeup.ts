/**
 * Reference maths of glammakeup's colour steps (SPEC §5.4); the GLSL in glam/face/glsl.ts is this line by line.
 * Everything blends in OKLab so the skin's own texture (its L variation) survives: lips keep (1 − α) of their light
 * and shade, blush only tints.
 */
import { clamp01, mix, smoothstep, type Vec3 } from "./color";
import type { LIP_FINISHES } from "../types";

export type LipFinish = (typeof LIP_FINISHES)[number];

/** α: how much of the target lightness replaces the lip's own, by finish (the rest is the lips' texture). */
export const LIP_ALPHA: Record<LipFinish, number> = { matte: 0.62, satin: 0.55, gloss: 0.5, shimmer: 0.52, ombre: 0.55 };

/** The lip pixel (OKLab) taken towards `target` (OKLab) at strength `k` (0..1): L partly, (a, b) mostly. */
export function lipLab(lab: Vec3, target: Vec3, finish: LipFinish, k: number): Vec3 {
  const a = LIP_ALPHA[finish] * clamp01(k);
  return [mix(lab[0], target[0], a), mix(lab[1], target[1], 0.88 * clamp01(k)), mix(lab[2], target[2], 0.88 * clamp01(k))];
}

/** Satin / gloss / shimmer lift: `spec` 0..1 (from the photo's own light and the finish's highlight). */
export function lipSpec(lab: Vec3, finish: LipFinish, spec: number): Vec3 {
  const s = clamp01(spec);
  const gain = finish === "gloss" ? 0.22 : finish === "shimmer" ? 0.16 : finish === "satin" ? 0.07 : 0;
  const L = lab[0] + gain * s * (0.5 + 0.5 * smoothstep(0.4, 0.8, lab[0]));
  const d = 1 - (finish === "gloss" ? 0.3 : 0.15) * s;
  return [L, lab[1] * d, lab[2] * d];
}

/** Ombre across the lips: `d` 0 at the lip line (inner colour) .. 1 at the outer edge. */
export const lipOmbre = (inner: Vec3, outer: Vec3, d: number): Vec3 => [mix(inner[0], outer[0], smoothstep(0, 1, d)), mix(inner[1], outer[1], smoothstep(0, 1, d)), mix(inner[2], outer[2], smoothstep(0, 1, d))];

/** Blush tint: the skin pixel taken towards the blush colour; `w` = placement mask × amount. L moves only a little. */
export function blushLab(lab: Vec3, target: Vec3, w: number): Vec3 {
  const k = clamp01(w);
  return [mix(lab[0], mix(lab[0], target[0], 0.35), k), mix(lab[1], target[1] * 0.9, 0.55 * k), mix(lab[2], target[2] * 0.9, 0.55 * k)];
}

/** Shadow gradient: weight of the colour at distance t from the lash line (0) towards the crease (1), by style. */
export function shadowWeight(style: "wash" | "smoky" | "cut-crease" | "halo" | "graphic", t: number, xe: number): number {
  const clampT = clamp01(t);
  switch (style) {
    case "wash":
      return 1 - smoothstep(0.0, 1.0, clampT);
    case "smoky":
      return Math.pow(1 - smoothstep(0.0, 1.35, t), 0.7);
    case "cut-crease":
    {
      const s = smoothstep(0.46, 0.5, t);
      return (1 - s) + s * 0.7 * (1 - smoothstep(0.5, 1.0, t));
    }
    case "halo":
      return (1 - smoothstep(0.0, 0.9, clampT)) * (1 - smoothstep(0.35, 1.0, Math.abs(2 * xe - 1)) * 0.65);
    case "graphic":
      return smoothstep(0.1, 0.14, t) * (1 - smoothstep(0.46, 0.5, t));
  }
}

/** How strongly the brow fill paints: the brow mask × fill × the strokes' texture 0..1. */
export const browWeight = (mask: number, fill: number, stroke: number): number => clamp01(mask * clamp01(fill) * (0.35 + 0.65 * stroke));
