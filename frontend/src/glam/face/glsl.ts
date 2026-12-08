/**
 * GLSL shared by the glam passes (Phase 25). The colour maths here is the GLSL twin of glam/math/*.ts: keep them
 * line by line equal (glam/math/*.test.ts and the GL check compare them). Positions are ISOTROPIC photo coordinates
 * (x × aspect, y; y down): `isoOf(uv)`. Never call smoothstep with edge0 ≥ edge1 (undefined in GLSL).
 */
import { F, FEAT_W } from "./features";

/** OKLab on linear sRGB, small helpers. */
export const GLSL_OKLAB = `
vec3 toOk(vec3 c) {
  c = max(c, 0.0);
  float l = pow(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b, 1.0 / 3.0);
  float m = pow(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b, 1.0 / 3.0);
  float s = pow(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b, 1.0 / 3.0);
  return vec3(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
              1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
              0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
}
vec3 fromOk(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.291485548 * c.z;
  float l = l_ * l_ * l_; float m = m_ * m_ * m_; float s = s_ * s_ * s_;
  return vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
              -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
              -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}
vec3 lchOk(float L, float C, float hDeg) { float h = radians(hDeg); return vec3(L, C * cos(h), C * sin(h)); }
float sat1(float x) { return clamp(x, 0.0, 1.0); }
`;

/** Face data: the features texture (glam/face/features.ts layout), the mesh and opening targets, the atlases. */
export const GLSL_FACE = `
uniform sampler2D u_feat;
uniform sampler2D u_mesh;
uniform sampler2D u_open;
uniform float u_aspect;
uniform int u_nf;
const int FT_CENTRE = ${F.CENTRE}; const int FT_BOX = ${F.BOX}; const int FT_BASIS = ${F.BASIS}; const int FT_POSE = ${F.POSE};
const int FT_LIGHT = ${F.LIGHT}; const int FT_IRIS_R = ${F.IRIS_R}; const int FT_IRIS_L = ${F.IRIS_L};
const int FT_EYE_R = ${F.EYE_R}; const int FT_EYE_L = ${F.EYE_L}; const int FT_DIR_R = ${F.DIR_R}; const int FT_DIR_L = ${F.DIR_L};
const int FT_MOUTH = ${F.MOUTH}; const int FT_LID_UP_R = ${F.LID_UP_R}; const int FT_LID_UP_L = ${F.LID_UP_L};
const int FT_LID_LO_R = ${F.LID_LO_R}; const int FT_LID_LO_L = ${F.LID_LO_L};
vec4 FT(int i, int f) { return texelFetch(u_feat, ivec2(i, f), 0); }
vec2 isoOf(vec2 uv) { return vec2(uv.x * u_aspect, 1.0 - uv.y); }
// the mesh target: canonical uv (rg), face number + 1 (b), coverage (a); 0 outside the face
vec4 meshPx() { return texelFetch(u_mesh, ivec2(gl_FragCoord.xy), 0); }
vec4 openPx(vec2 uv) { return texture(u_open, uv); }
// head space of face f: x across (face heights), t up (face heights above the face centre)
vec2 headSpace(vec2 P, int f) {
  vec4 c = FT(FT_CENTRE, f); vec4 b = FT(FT_BASIS, f); vec2 d = P - c.xy;
  return vec2(dot(d, b.zw), dot(d, b.xy)) / max(c.z, 1e-4);
}
vec2 polyPt(int base, int k, int f) { vec4 t = FT(base + k / 2, f); return (k - (k / 2) * 2 == 0) ? t.xy : t.zw; }
// (distance, position 0..1 outer to inner) of p to the 9-point polyline starting at feature texel base
vec2 polyDist(vec2 p, int base, int f) {
  float best = 1e9; float bs = 0.0; vec2 a = polyPt(base, 0, f);
  for (int k = 1; k < 9; k++) {
    vec2 b = polyPt(base, k, f); vec2 ba = b - a;
    float h = clamp(dot(p - a, ba) / max(dot(ba, ba), 1e-12), 0.0, 1.0);
    float d = length(p - a - ba * h);
    if (d < best) { best = d; bs = (float(k - 1) + h) / 8.0; }
    a = b;
  }
  return vec2(best, bs);
}
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-12), 0.0, 1.0); return length(pa - ba * h); }
// distance to a tapered segment: width w0 at a, w1 at b (negative inside)
float sdTaper(vec2 p, vec2 a, vec2 b, float w0, float w1) {
  vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-12), 0.0, 1.0);
  return length(pa - ba * h) - mix(w0, w1, h);
}
`;

/** The three region atlases (regionAtlas.ts) sampled at canonical uv (v up). */
export const GLSL_ATLAS = `
uniform sampler2D u_atlasA; uniform sampler2D u_atlasB; uniform sampler2D u_atlasC;
vec4 atA(vec2 c) { return texture(u_atlasA, vec2(c.x, 1.0 - c.y)); }
vec4 atB(vec2 c) { return texture(u_atlasB, vec2(c.x, 1.0 - c.y)); }
vec4 atC(vec2 c) { return texture(u_atlasC, vec2(c.x, 1.0 - c.y)); }
`;

/** glam/math/skin.ts skinPixel. prm = (smooth, even, glow, keepTexture); ch = (contour, highlight). */
export const GLSL_SKIN_MATH = `
vec3 glamSkinPixel(vec3 src, vec3 smoothed, float mask, float zoneHigh, float zoneContour, vec3 stats, vec4 prm, vec2 ch, vec3 tint) {
  float w = sat1(prm.x * mask) * (1.0 - sat1(prm.w));
  vec3 c = src + (smoothed - src) * w;
  vec3 lab = toOk(c);
  float k = sat1(prm.y * 0.85 * mask);
  lab.y = stats.y + (lab.y - stats.y) * (1.0 - k);
  lab.z = stats.z + (lab.z - stats.z) * (1.0 - k);
  lab.x += sat1(prm.z) * mask * zoneHigh * smoothstep(0.3, 0.85, lab.x) * 0.04;
  c = fromOk(lab);
  float f = 1.0 - 0.24 * sat1(ch.x * mask * zoneContour);
  c = c * f;
  float hk = 0.5 * sat1(ch.y) * mask * zoneHigh;
  float tm = max(max(max(tint.r, tint.g), tint.b), 1e-4);
  vec3 tn = tint / tm;
  c = max(c, 0.0);
  c = c + (1.0 - min(c, vec3(1.0))) * c * tn * hk;
  return max(c, 0.0);
}
`;

/** glam/math/hair.ts */
export const GLSL_HAIR_MATH = `
vec3 glamHairLab(vec3 lab, vec3 target) {
  float dl = target.x - lab.x;
  float g = dl > 0.0 ? 0.55 : 0.5;
  float L = lab.x + clamp(g * dl, -0.3, 0.28);
  float cs = sat1(0.4 + 0.8 * L);
  return vec3(L, mix(lab.y, target.y * cs, 0.9), mix(lab.z, target.z * cs, 0.9));
}
float glamHairU(float t) { return sat1((0.62 - t) / 1.1); }
float glamRootsWeight(float u) { return smoothstep(0.1, 0.55, u); }
vec3 glamRainbow(float x, float t) { return lchOk(0.78, 0.14, 360.0 * fract(0.5 + 1.3 * x + 0.45 * t)); }
vec3 glamHairShine(vec3 lab, float shine, float band) {
  float w = sat1(shine) * sat1(band);
  float L = lab.x + w * 0.18 * (0.4 + 0.6 * smoothstep(0.45, 0.9, lab.x));
  float d = 1.0 - 0.4 * w;
  return vec3(L, lab.y * d, lab.z * d);
}
float glamShineBand(float t) { float d = (t - 0.3) / 0.14; return exp(-d * d); }
`;

/** glam/math/makeup.ts */
export const GLSL_MAKEUP_MATH = `
vec3 glamLipLab(vec3 lab, vec3 target, float alpha, float k) {
  float a = alpha * sat1(k);
  return vec3(mix(lab.x, target.x, a), mix(lab.y, target.y, 0.88 * sat1(k)), mix(lab.z, target.z, 0.88 * sat1(k)));
}
vec3 glamLipSpec(vec3 lab, float gain, float drain, float spec) {
  float s = sat1(spec);
  float L = lab.x + gain * s * (0.5 + 0.5 * smoothstep(0.4, 0.8, lab.x));
  float d = 1.0 - drain * s;
  return vec3(L, lab.y * d, lab.z * d);
}
vec3 glamBlushLab(vec3 lab, vec3 target, float w) {
  float k = sat1(w);
  return vec3(mix(lab.x, mix(lab.x, target.x, 0.35), k), mix(lab.y, target.y * 0.9, 0.55 * k), mix(lab.z, target.z * 0.9, 0.55 * k));
}
// style: 0 wash, 1 smoky, 2 cut-crease, 3 halo, 4 graphic
float glamShadowWeight(int style, float t, float xe) {
  float ct = sat1(t);
  if (style == 0) return 1.0 - smoothstep(0.0, 1.0, ct);
  if (style == 1) return pow(1.0 - smoothstep(0.0, 1.35, t), 0.7);
  if (style == 2) { float s = smoothstep(0.46, 0.5, t); return (1.0 - s) + s * 0.7 * (1.0 - smoothstep(0.5, 1.0, t)); }
  if (style == 3) return (1.0 - smoothstep(0.0, 0.9, ct)) * (1.0 - smoothstep(0.35, 1.0, abs(2.0 * xe - 1.0)) * 0.65);
  return smoothstep(0.1, 0.14, t) * (1.0 - smoothstep(0.46, 0.5, t));
}
float glamBrowWeight(float mask, float fill, float stroke) { return sat1(mask * sat1(fill) * (0.35 + 0.65 * stroke)); }
`;

/** glam/math/eyes.ts */
export const GLSL_EYES_MATH = `
vec3 glamIrisTint(vec3 lab, vec3 target, float k) {
  float kk = sat1(k);
  float L = lab.x + clamp((target.x - lab.x) * 0.35, -0.12, 0.2) * kk;
  float cs = sat1(0.45 + 0.9 * L);
  return vec3(L, mix(lab.y, target.y * cs, 0.85 * kk), mix(lab.z, target.z * cs, 0.85 * kk));
}
vec3 glamIrisSolid(vec3 lab, vec3 target, float k) {
  float kk = sat1(k);
  return vec3(mix(lab.x, target.x, 0.7 * kk), mix(lab.y, target.y, kk), mix(lab.z, target.z, kk));
}
float glamRingMix(float d) { return smoothstep(0.5, 0.7, d); }
float glamPupilKeep(float d) { return 1.0 - smoothstep(0.35, 0.45, d); }
vec3 glamWhitesLab(vec3 lab, float brighten, float w) {
  float g = sat1(brighten * 2.0) * sat1(w) * smoothstep(0.35, 0.7, lab.x);
  return vec3(lab.x + (1.0 - lab.x) * 0.45 * g, lab.y * (1.0 - 0.6 * g), lab.z * (1.0 - 0.3 * g));
}
`;

/** glam/math/paint.ts */
export const GLSL_PAINT_MATH = `
vec3 glamPaintMatte(vec3 c, vec3 art, float a, float opacity) {
  float shade = mix(1.0, min(max(luma(c) * 1.5, 0.5), 1.2), 0.35);
  float k = sat1(a * opacity);
  return mix(c, art * shade, k);
}
float glamShimmerGlint(vec2 cell, float seed, float phase) {
  float h = hash21(vec2(cell.x + seed * 13.7, cell.y + seed * 7.1));
  float on = h > 0.93 ? 1.0 : 0.0;
  return on * (0.5 + 0.5 * sin(6.2831853 * (hash21(vec2(cell.y, cell.x + seed)) + phase)));
}
float glamGlitterFlake(vec2 cell, float seed, float phase) {
  float h = hash21(vec2(cell.x * 1.37 + seed * 3.1, cell.y * 1.11 + seed * 5.3));
  if (h < 0.62) return 0.0;
  float twinkle = 0.5 + 0.5 * sin(6.2831853 * (hash21(vec2(cell.x + 9.1, cell.y + seed)) + phase));
  return (0.35 + 1.25 * twinkle) * ((h - 0.62) / 0.38 * 0.4 + 0.6);
}
`;

export const FEATURE_TEXELS = FEAT_W;
