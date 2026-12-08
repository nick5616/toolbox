/**
 * Glam makeup (Phase 25 Glam, SPEC §5.4): colour that keeps the skin's texture. Everything but the liner and the
 * lashes blends in OKLab (glam/math/makeup.ts is the reference of the colour steps); regions come from the region
 * atlas sampled at the canonical UV that meshDraw wrote for the pixel, the lips' and eyes' openings are cut with the
 * opening target, and the lid-relative shapes (shadow gradients, liner, lashes) are measured from the eyelid polylines
 * in the face features.
 *
 * - lips: matte / satin / gloss (a specular blob on the lower lip that follows the light and the photo's own
 *   luminance) / shimmer (seeded glints) / ombre (colour → colour2 from the outer edge to the lip line);
 * - blush: apple / draped / nose / heart / lifted placements (atlas channels);
 * - shadow: wash / smoky / cut-crease / halo / graphic by the distance from the lash line;
 * - liner: tight / wing / puppy / cat / graphic / glitter drawn as distance fields along the upper lid;
 * - lashes: procedural curved strands along the upper lid; brows: strokes in the brow colour (default: the brow's own
 *   colour, darker).
 * Brow lift and contour/highlight are not here (shape and skin take them). Exact identity for "{}", no faces or
 * amount 0. Anything that twinkles uses `f.integral("rate")` as its clock.
 */
import { GlamGL } from "../../glam/face/gl";
import { GLSL_ATLAS, GLSL_FACE, GLSL_MAKEUP_MATH, GLSL_OKLAB, GLSL_PAINT_MATH } from "../../glam/face/glsl";
import { aspectOf, Blit, drawable, linOf, okOf } from "../../glam/face/passKit";
import { BLUSH_PLACEMENTS, LASH_STYLES, LINER_STYLES, LIP_FINISHES, SHADOW_STYLES, type MakeupPayload } from "../../glam/types";
import { FULLSCREEN_VS, Program, type Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

export const GLAMMAKEUP_FS = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_FACE}
${GLSL_ATLAS}
${GLSL_MAKEUP_MATH}
${GLSL_PAINT_MATH}
uniform vec4 u_lip; uniform vec3 u_lipC; uniform vec3 u_lipC2;      // amount, finish, alpha, 0
uniform vec3 u_blush; uniform vec3 u_blushC;                         // amount, placement, 0
uniform vec4 u_sh; uniform vec3 u_shC0; uniform vec3 u_shC1; uniform vec3 u_shC2; // amount, style, shimmer, ncolors
uniform vec3 u_ln; uniform vec3 u_lnC;                               // amount, style, 0 ; linear rgb
uniform vec3 u_lash;                                                 // amount, style, 0
uniform vec3 u_brow; uniform vec3 u_browC;                           // fill, has colour, 0 ; OKLab
uniform float u_phase;

float lashCoverage(vec2 P, int f, int e, float px, float style) {
  int base = e == 0 ? FT_LID_UP_R : FT_LID_UP_L;
  vec4 ey = FT(e == 0 ? FT_EYE_R : FT_EYE_L, f);
  vec4 dr = FT(e == 0 ? FT_DIR_R : FT_DIR_L, f);
  float eW = ey.z; vec2 out_ = dr.xy; vec2 n = dr.zw;
  vec2 d = P - ey.xy;
  if (dot(d, d) > 2.2 * eW * eW || dot(d, n) < -0.25 * eW) return 0.0;
  float cov = 0.0;
  int cnt = style < 0.5 ? 12 : style < 1.5 ? 16 : 10;
  float len = style < 0.5 ? 0.30 : style < 1.5 ? 0.42 : 0.52;
  float thick = style < 0.5 ? 0.010 : style < 1.5 ? 0.014 : 0.012;
  for (int i = 0; i < 16; i++) {
    if (i >= cnt) break;
    float s = (float(i) + 0.5) / float(cnt);
    float fk = s * 8.0; int k0 = int(floor(fk)); float fr = fk - float(k0);
    vec2 B = mix(polyPt(base, k0, f), polyPt(base, min(k0 + 1, 8), f), fr);
    float hsh = hash21(vec2(float(i) * 1.7 + float(e) * 11.0, float(f) * 3.3));
    float l = eW * len * (0.65 + 0.55 * (1.0 - s)) * (style > 1.5 ? (0.7 + 0.6 * step(0.5, fract(float(i) * 0.5))) : 0.85 + 0.3 * hsh);
    vec2 dir = normalize(n + out_ * (0.95 * (1.0 - s) - 0.15));
    vec2 mid = B + dir * l * 0.5;
    vec2 tip = B + dir * l + (n * 0.12 + out_ * 0.1) * l;
    float r = eW * thick;
    float c1 = 1.0 - smoothstep(-px, px, sdTaper(P, B, mid, r, r * 0.7));
    float c2 = 1.0 - smoothstep(-px, px, sdTaper(P, mid, tip, r * 0.7, r * 0.1));
    cov = max(cov, max(c1, c2));
  }
  return cov;
}

float linerCoverage(vec2 P, int f, int e, float px, float style, out float flake) {
  flake = 0.0;
  int base = e == 0 ? FT_LID_UP_R : FT_LID_UP_L;
  vec4 ey = FT(e == 0 ? FT_EYE_R : FT_EYE_L, f);
  vec4 dr = FT(e == 0 ? FT_DIR_R : FT_DIR_L, f);
  float eW = ey.z; vec2 out_ = dr.xy; vec2 n = dr.zw;
  vec2 d = P - ey.xy;
  if (dot(d, d) > 4.5 * eW * eW) return 0.0;
  vec2 O = polyPt(base, 0, f);
  float wLine = style < 0.5 ? 0.05 : style < 1.5 ? 0.06 : style < 2.5 ? 0.075 : style < 3.5 ? 0.075 : style < 4.5 ? 0.06 : 0.05;
  float dl = polyDist(P, base, f).x;
  float cov = 1.0 - smoothstep(wLine * eW * 0.5 - px, wLine * eW * 0.5 + px, dl);
  if (style > 0.5 && style < 1.5) {
    vec2 tip = O + out_ * (0.55 * eW) + n * (0.22 * eW);
    cov = max(cov, 1.0 - smoothstep(-px, px, sdTaper(P, O - out_ * (0.12 * eW), tip, 0.03 * eW, 0.004 * eW)));
  } else if (style > 1.5 && style < 2.5) {
    vec2 tip = O + out_ * (0.1 * eW) - n * (0.45 * eW);
    cov = max(cov, 1.0 - smoothstep(-px, px, sdTaper(P, O, tip, 0.035 * eW, 0.01 * eW)));
  } else if (style > 2.5 && style < 3.5) {
    vec2 tip = O + out_ * (0.9 * eW) + n * (0.4 * eW);
    cov = max(cov, 1.0 - smoothstep(-px, px, sdTaper(P, O - out_ * (0.15 * eW), tip, 0.04 * eW, 0.005 * eW)));
  } else if (style > 3.5 && style < 4.5) {
    float d2 = polyDist(P - n * (0.36 * eW), base, f).x;
    cov = max(cov, 1.0 - smoothstep(0.03 * eW - px, 0.03 * eW + px, d2));
  } else if (style > 4.5) {
    float band = 1.0 - smoothstep(0.05 * eW, 0.12 * eW, dl);
    vec2 cell = floor(P / (0.011 * eW));
    float fl = glamGlitterFlake(cell, float(f) * 2.0 + float(e), u_phase);
    flake = band * step(0.001, fl) * min(fl, 1.0);
    cov = max(cov, band * step(0.001, fl) * 0.85);
  }
  return cov;
}

void main() {
  vec4 s = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  vec4 M = meshPx();
  int f = int(M.b + 0.5) - 1;
  if (f < 0) { o = s; return; }
  vec2 cuv = M.rg;
  vec2 P = isoOf(uv);
  float al = max(s.a, 1e-4);
  vec3 col = s.rgb / al;
  vec3 lab = toOk(col);
  vec3 lab0 = lab;
  vec4 op = openPx(uv);
  vec4 aA = atA(cuv); vec4 aB = atB(cuv); vec4 aC = atC(cuv);
  vec4 mouth = FT(FT_MOUTH, f); vec4 basis = FT(FT_BASIS, f); vec4 light = FT(FT_LIGHT, f); vec4 ctr = FT(FT_CENTRE, f);
  float px = 1.0 / u_res.y;
  float seedF = float(f) * 5.3;
  float eyeOpen = smoothstep(0.2, 0.8, op.g);
  float mouthOpen = smoothstep(0.35, 0.65, op.r);

  // ---- blush
  if (u_blush.x > 0.0) {
    int pl = int(u_blush.y + 0.5);
    float m = pl == 0 ? aC.r : pl == 1 ? aC.g : pl == 2 ? aC.b : pl == 3 ? aB.b : aC.a;
    m *= (1.0 - eyeOpen) * (1.0 - aA.r);
    lab = glamBlushLab(lab, u_blushC, m * u_blush.x);
  }

  // ---- eye shadow
  if (u_sh.x > 0.0) {
    float Z = aA.g * (1.0 - eyeOpen);
    if (Z > 0.002) {
      bool rightEye = dot(P - ctr.xy, basis.zw) < 0.0;
      vec4 ey = FT(rightEye ? FT_EYE_R : FT_EYE_L, f);
      vec2 pd = polyDist(P, rightEye ? FT_LID_UP_R : FT_LID_UP_L, f);
      float t = pd.x / (0.62 * ey.z);
      float xe = pd.y;
      int st = int(u_sh.y + 0.5);
      float w = glamShadowWeight(st, t, xe) * Z * sat1(u_sh.x);
      vec3 c = u_shC0;
      if (u_sh.w > 1.5) c = mix(u_shC0, u_shC1, smoothstep(0.1, 0.8, t));
      if (st == 2) c = mix(u_shC0, u_sh.w > 1.5 ? u_shC1 : u_shC0, smoothstep(0.46, 0.5, t));
      if (u_sh.w > 2.5) c = mix(c, u_shC2, max(smoothstep(0.75, 1.0, t), smoothstep(0.82, 1.0, xe) * (1.0 - smoothstep(0.0, 0.5, t))));
      lab = glamLipLab(lab, c, 0.5, w * 0.85);
      if (u_sh.z > 0.0) {
        float g = glamShimmerGlint(floor(cuv * 260.0), seedF + 1.0, u_phase) * w * u_sh.z;
        lab = vec3(lab.x + 0.2 * g, lab.y * (1.0 - 0.4 * g), lab.z * (1.0 - 0.4 * g));
      }
    }
  }

  // ---- lips
  if (u_lip.x > 0.0) {
    float m = aA.r * (1.0 - mouthOpen);
    if (m > 0.002) {
      vec2 lp = P - mouth.xy;
      float lx = dot(lp, basis.zw) / mouth.z; float ly = dot(lp, basis.xy) / mouth.z;
      int fin = int(u_lip.y + 0.5);
      vec3 T = u_lipC;
      if (fin == 4) T = mix(u_lipC2, u_lipC, smoothstep(0.0, 1.0, clamp(abs(ly) / 0.13, 0.0, 1.0)));
      vec3 labIn = lab;
      lab = glamLipLab(lab, T, u_lip.z, m * u_lip.x);
      float own = smoothstep(0.5, 0.95, labIn.x);
      float spec = 0.0; float gain = 0.0; float drain = 0.15;
      if (fin == 1) { spec = own; gain = 0.07; }
      else if (fin == 2) {
        float bx = 0.35 * light.x; float by = -0.075;
        float ux = (lx - bx) / 0.22; float uy = (ly - by) / 0.045;
        float bl = exp(-ux * ux - uy * uy);
        spec = clamp(bl + 0.35 * own, 0.0, 1.0); gain = 0.22; drain = 0.3;
      } else if (fin == 3) {
        spec = clamp(0.3 * own + glamShimmerGlint(floor(vec2(lx, ly) * 46.0), seedF + 2.0, u_phase), 0.0, 1.0); gain = 0.16;
      }
      if (gain > 0.0) {
        vec3 sp = glamLipSpec(lab, gain, drain, spec * u_lip.x);
        lab = mix(lab, sp, m);
      }
    }
  }

  // ---- brows
  if (u_brow.x > 0.0 && aA.b > 0.002) {
    vec2 q = vec2(dot(P, basis.xy), dot(P, basis.zw));
    float stroke = smoothstep(0.35, 0.7, vnoise(vec2(q.x * 260.0, q.y * 30.0 + seedF)));
    float w = glamBrowWeight(aA.b, u_brow.x, stroke);
    vec3 tgt = u_brow.y > 0.5 ? u_browC : vec3(lab.x * 0.7, lab.y * 1.1, lab.z * 1.1);
    lab = glamLipLab(lab, tgt, 0.5, w * 0.9);
  }

  col = max(fromOk(lab), 0.0);

  // ---- liner and lashes (drawn over the colour)
  if (u_ln.x > 0.0 || u_lash.x > 0.0) {
    for (int e = 0; e < 2; e++) {
      if (u_ln.x > 0.0) {
        float flake = 0.0;
        float lc = linerCoverage(P, f, e, px, u_ln.y, flake);
        col = mix(col, u_lnC, lc * sat1(u_ln.x) * 0.95);
        col += vec3(1.1) * flake * sat1(u_ln.x) * 0.5;
      }
      if (u_lash.x > 0.0) {
        float lk = lashCoverage(P, f, e, px, u_lash.y);
        col = mix(col, vec3(0.012, 0.010, 0.010), lk * sat1(u_lash.x) * 0.92);
      }
    }
  }
  o = vec4(col * s.a, s.a);
}`;

const idx = <T extends string>(list: readonly T[], v: T | undefined): number => Math.max(0, v ? list.indexOf(v) : 0);
/** Lip alpha by finish (glam/math/makeup.ts LIP_ALPHA, in LIP_FINISHES order). */
const LIP_ALPHAS = [0.62, 0.55, 0.5, 0.52, 0.55];

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  let prog: Program | null = null;
  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<MakeupPayload>(f);
      const mk = d?.p.makeup;
      const am = d?.amount ?? 0;
      const k = (v: number | undefined) => Math.min(1, Math.max(0, (v ?? 0) * am));
      if (!d || !mk || (k(mk.lips?.amount) + k(mk.blush?.amount) + k(mk.shadow?.amount) + k(mk.liner?.amount) + k(mk.lashes?.amount) + k(mk.brows?.fill) <= 0)) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      const g = GlamGL.of(gl);
      const faceIn = { faces: d.p.faces, aspect, w: output.w, h: output.h, atlas: true };
      g.prepare(faceIn);
      prog ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + GLAMMAKEUP_FS);
      output.bind();
      prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
      g.bind(prog, 1, faceIn);
      const lips = mk.lips, blush = mk.blush, sh = mk.shadow, ln = mk.liner, la = mk.lashes, br = mk.brows;
      const finish = idx(LIP_FINISHES, lips?.finish);
      prog.f4("u_lip", k(lips?.amount), finish, LIP_ALPHAS[finish] ?? 0.55, 0);
      prog.f3("u_lipC", okOf(lips?.color, "#d6537a") as [number, number, number]).f3("u_lipC2", okOf(lips?.color2 ?? lips?.color, "#d6537a") as [number, number, number]);
      prog.f3("u_blush", [k(blush?.amount), idx(BLUSH_PLACEMENTS, blush?.placement), 0]).f3("u_blushC", okOf(blush?.color, "#ff8fa3") as [number, number, number]);
      const cols = sh?.colors ?? [];
      const c0 = cols[0] ?? "#c98bb9";
      prog.f4("u_sh", k(sh?.amount), idx(SHADOW_STYLES, sh?.style), Math.min(1, Math.max(0, (sh?.shimmer ?? 0) * am)), Math.min(3, Math.max(1, cols.length)));
      prog.f3("u_shC0", okOf(c0, "#c98bb9") as [number, number, number]).f3("u_shC1", okOf(cols[1] ?? c0, "#c98bb9") as [number, number, number]).f3("u_shC2", okOf(cols[2] ?? cols[1] ?? c0, "#c98bb9") as [number, number, number]);
      prog.f3("u_ln", [k(ln?.amount), idx(LINER_STYLES, ln?.style), 0]).f3("u_lnC", linOf(ln?.color, "#1a1015") as [number, number, number]);
      prog.f3("u_lash", [k(la?.amount), idx(LASH_STYLES, la?.style), 0]);
      prog.f3("u_brow", [k(br?.fill), br?.color ? 1 : 0, 0]).f3("u_browC", okOf(br?.color, "#4a3426") as [number, number, number]);
      prog.f1("u_phase", 0.35 * f.integral("rate"));
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      prog?.dispose();
    },
  };
}

registerPost({
  type: "glammakeup",
  label: "Glam makeup",
  kind: "pass",
  params: GLAM_PARAMS,
  create,
});
