/**
 * Reference maths of glamskin's colour step (SPEC §5.4). The GLSL in glam/face/glsl.ts (`glamSkin`) is this function
 * line by line. Linear sRGB in and out; OKLab inside.
 *
 * The rules that keep the person's tone:
 *  - smoothing mixes towards a blurred copy (the mean is the blur's mean);
 *  - `even` pulls (a, b) towards the face's OWN mean (a, b), so their mean cannot move, and never touches L;
 *  - `glow` adds a small, capped sheen to L on high planes only;
 *  - contour multiplies the person's own colour down, highlight screens their own colour up (both relative).
 */
import { clamp01, linearToOklab, oklabToLinear, smoothstep, type Vec3 } from "./color";

export const SKIN_EVEN_K = 0.85;
export const SKIN_GLOW_PEAK = 0.04;
export const SKIN_CONTOUR_DARK = 0.24;
export const SKIN_HIGHLIGHT_K = 0.5;

export interface SkinParams {
  smooth: number;
  even: number;
  glow: number;
  keepTexture: number;
  contour: number;
  highlight: number;
}

export const NO_SKIN: SkinParams = { smooth: 0, even: 0, glow: 0, keepTexture: 0.5, contour: 0, highlight: 0 };

export interface SkinPixel {
  /** The photo's colour and its edge-aware blurred version (linear). */
  src: Vec3;
  smoothed: Vec3;
  /** 0..1 the skin mask (face skin without eyes, brows, lips, nostrils; feathered). */
  mask: number;
  /** 0..1 the high-plane zone (forehead, nose bridge, cheekbones, chin) and the contour band. */
  zoneHigh: number;
  zoneContour: number;
}

/** The face's own mean OKLab colour of its skin (what `even` pulls towards). */
export type SkinStats = Vec3;

/** One skin pixel through smoothing, evening, glow, contour and highlight. `tint` is the highlight's colour (linear). */
export function skinPixel(p: SkinPixel, stats: SkinStats, prm: SkinParams, tint: Vec3 = [1, 1, 1]): Vec3 {
  // 1. edge-aware smoothing with the pores added back
  const w = clamp01(prm.smooth * p.mask) * (1 - clamp01(prm.keepTexture));
  let c: Vec3 = [p.src[0] + (p.smoothed[0] - p.src[0]) * w, p.src[1] + (p.smoothed[1] - p.src[1]) * w, p.src[2] + (p.smoothed[2] - p.src[2]) * w];
  // 2. even + 3. glow in OKLab
  const lab = linearToOklab([Math.max(c[0], 0), Math.max(c[1], 0), Math.max(c[2], 0)]);
  const k = clamp01(prm.even * SKIN_EVEN_K * p.mask);
  lab[1] = stats[1] + (lab[1] - stats[1]) * (1 - k);
  lab[2] = stats[2] + (lab[2] - stats[2]) * (1 - k);
  lab[0] += clamp01(prm.glow) * p.mask * p.zoneHigh * smoothstep(0.3, 0.85, lab[0]) * SKIN_GLOW_PEAK;
  c = oklabToLinear(lab);
  // 4. contour: the person's own colour, darker
  const f = 1 - SKIN_CONTOUR_DARK * clamp01(prm.contour * p.mask * p.zoneContour);
  c = [c[0] * f, c[1] * f, c[2] * f];
  // 5. highlight: the person's own colour, screened up (tinted when asked)
  const hk = SKIN_HIGHLIGHT_K * clamp01(prm.highlight) * p.mask * p.zoneHigh;
  const tm = Math.max(tint[0], tint[1], tint[2], 1e-4);
  const tn: Vec3 = [tint[0] / tm, tint[1] / tm, tint[2] / tm];
  c = [0, 1, 2].map((i) => {
    const x = Math.max(c[i] as number, 0);
    return x + (1 - Math.min(x, 1)) * x * (tn[i] as number) * hk;
  }) as Vec3;
  return [Math.max(c[0], 0), Math.max(c[1], 0), Math.max(c[2], 0)];
}

/** Mask-weighted mean OKLab of linear colours (the stats pass's job on the GPU; tests use it as the truth). */
export function skinMeanLab(colors: readonly Vec3[], masks: readonly number[]): Vec3 {
  let L = 0, a = 0, b = 0, w = 0;
  colors.forEach((c, i) => {
    const m = masks[i] as number;
    const lab = linearToOklab(c);
    L += lab[0] * m;
    a += lab[1] * m;
    b += lab[2] * m;
    w += m;
  });
  return w > 0 ? [L / w, a / w, b / w] : [0, 0, 0];
}
