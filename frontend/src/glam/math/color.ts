/**
 * Colour helpers of the glam passes' reference maths (Phase 25). The glam passes work in OKLab on LINEAR sRGB
 * (the engine's linear light); glam/face/glsl.ts has the same functions in GLSL. Keep the two line by line equal.
 */
export type Vec3 = [number, number, number];

export const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
export const clamp = (x: number, a: number, b: number): number => Math.max(a, Math.min(b, x));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-9));
  return t * t * (3 - 2 * t);
}
export const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const fract = (x: number): number => x - Math.floor(x);

/** The engine's luma weights (viz/gl/glsl.ts `luma`). */
export const luma = (c: Vec3): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export const srgbToLinear = (x: number): number => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
export const linearToSrgb = (x: number): number => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

/** Linear sRGB → OKLab (L 0..1, a and b about ±0.4). */
export function linearToOklab(c: Vec3): Vec3 {
  const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
  const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
  const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLab → linear sRGB (unclamped). */
export function oklabToLinear(c: Vec3): Vec3 {
  const l_ = c[0] + 0.3963377774 * c[1] + 0.2158037573 * c[2];
  const m_ = c[0] - 0.1055613458 * c[1] - 0.0638541728 * c[2];
  const s_ = c[0] - 0.0894841775 * c[1] - 1.291485548 * c[2];
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** "#rrggbb" → linear sRGB (bad input = mid grey). */
export function hexToLin(hex: string): Vec3 {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return [0.2158605, 0.2158605, 0.2158605];
  const n = parseInt(m[1] as string, 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

/** OKLab of "#rrggbb". */
export const hexToOklab = (hex: string): Vec3 => linearToOklab(hexToLin(hex));

/** GLSL hash21 (viz/gl/glsl.ts): a float32-ish reproduction used by the references of procedural parts. */
export function hash21(x: number, y: number): number {
  let p3x = fract(x * 0.1031), p3y = fract(y * 0.1031), p3z = fract(x * 0.1031);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d;
  p3y += d;
  p3z += d;
  return fract((p3x + p3y) * p3z);
}

/** OKLCH → OKLab. */
export const lch = (L: number, C: number, hDeg: number): Vec3 => [L, C * Math.cos((hDeg * Math.PI) / 180), C * Math.sin((hDeg * Math.PI) / 180)];
