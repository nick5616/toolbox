/**
 * Glam skin (Phase 25 Glam, SPEC §5.4): smoothing, evening, glow, contour and highlight on the face's skin.
 *
 * Stages (each pass is skipped when it has nothing to do):
 *  1. two separable edge-aware blurs (a bilateral: spatial Gaussian × a range term on the square root of luma) of the
 *     photo, radius scaled by the face size. (A guided filter was the spec's wording; this is the same job at a third
 *     of the cost. Recorded in DECISIONS.)
 *  2. stats: per face, the mean OKLab colour of its skin, from ≤ 64 landmark samples (forehead, cheeks, chin) weighted
 *     by the parts map. `even` pulls (a, b) towards this mean, so the tone cannot shift.
 *  3. the final pass: mask = parts-map face skin × the mesh's coverage minus eyes (dilated), lips, brows and nostrils
 *     (`body` adds the body-skin class); the colour step is glam/math/skin.ts `skinPixel` (GLSL twin in glsl.ts).
 * Skin tone is never changed: nothing here has a lighten, whiten or tan control, `even` keeps the mean (a, b), glow is
 * capped at +0.04 OKLab L on high planes and contour/highlight are relative to the person's own colour.
 */
import { GlamGL } from "../../glam/face/gl";
import { SKIN_SAMPLES } from "../../glam/face/features";
import { GLSL_ATLAS, GLSL_FACE, GLSL_OKLAB, GLSL_SKIN_MATH } from "../../glam/face/glsl";
import { aspectOf, Blit, drawable, Scratch } from "../../glam/face/passKit";
import { hexToLin } from "../../glam/math/color";
import type { SkinPayload } from "../../glam/types";
import { GLSL_AUXST, GLSL_PARTS, partsUniforms } from "../edit/clipAux";
import { FULLSCREEN_VS, Program, Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

const BILATERAL = `
precision highp sampler2D;
uniform vec2 u_dir; uniform float u_rad; uniform float u_sig;
void main() {
  vec4 c = texture(u_src, uv);
  vec3 gc = sqrt(max(c.rgb, 0.0));
  float stepPx = max(u_rad / 6.0, 0.5);
  vec3 acc = c.rgb; float wsum = 1.0;
  for (int i = 1; i <= 6; i++) {
    float fi = float(i);
    float ws = exp(-0.5 * fi * fi / 9.0);
    for (int sg = 0; sg < 2; sg++) {
      vec2 off = u_dir * (stepPx * fi) * (sg == 0 ? 1.0 : -1.0);
      vec3 s = texture(u_src, uv + off).rgb;
      vec3 dg = (sqrt(max(s, 0.0)) - gc) / u_sig;
      float w = ws * exp(-dot(dg, dg));
      acc += s * w; wsum += w;
    }
  }
  o = vec4(acc / wsum, c.a);
}`;

const STATS = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_AUXST}
${GLSL_PARTS}
uniform sampler2D u_pts; uniform int u_ns; uniform int u_sv[64];
void main() {
  int f = int(gl_FragCoord.x);
  vec3 sum = vec3(0.0); float wsum = 0.0;
  for (int k = 0; k < 64; k++) {
    if (k >= u_ns) break;
    vec2 p = texelFetch(u_pts, ivec2(u_sv[k], f), 0).xy;
    vec2 suv = vec2(p.x, 1.0 - p.y);
    float w = u_hasParts > 0.5 ? faceSkinAt(suv) : 1.0;
    vec4 c = texture(u_src, suv);
    sum += toOk(c.rgb / max(c.a, 1e-4)) * w; wsum += w;
  }
  o = vec4(wsum > 0.0 ? sum / wsum : vec3(0.0), wsum);
}`;

export const GLAMSKIN_FINAL = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_AUXST}
${GLSL_PARTS}
${GLSL_FACE}
${GLSL_ATLAS}
${GLSL_SKIN_MATH}
uniform sampler2D u_blur; uniform sampler2D u_stats;
uniform vec4 u_prm; uniform vec2 u_ch; uniform vec3 u_tint; uniform float u_body;
void main() {
  vec4 s = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  vec4 M = meshPx();
  int f = int(M.b + 0.5) - 1;
  vec2 cuv = M.rg;
  float cov = texture(u_mesh, uv).a;
  float faceSel = u_hasParts > 0.5 ? faceSkinAt(uv) : 1.0;
  float keep = 1.0;
  float zh = 0.0; float zc = 0.0;
  if (f >= 0) {
    // eyes (dilated a little), lips, brows, nostrils stay as they are
    vec4 eye = FT(FT_EYE_R, f);
    float e = 0.12 * eye.z / u_aspect;
    float eo = max(max(texture(u_open, uv).g, texture(u_open, uv + vec2(e, 0.0)).g), max(texture(u_open, uv - vec2(e, 0.0)).g, max(texture(u_open, uv + vec2(0.0, e * u_aspect)).g, texture(u_open, uv - vec2(0.0, e * u_aspect)).g)));
    vec4 a = atA(cuv);
    keep = (1.0 - smoothstep(0.1, 0.6, eo)) * (1.0 - a.r) * (1.0 - 0.9 * a.b) * (1.0 - a.a);
    vec4 b = atB(cuv);
    zh = b.g; zc = b.r;
  }
  float faceMask = faceSel * cov * keep;
  float bodyMask = u_body * skinAt(uv) * keep * (u_hasParts > 0.5 ? 1.0 : 0.0);
  float mask = max(faceMask, bodyMask);
  if (mask < 0.0005) { o = s; return; }
  vec4 st = texelFetch(u_stats, ivec2(max(f, 0), 0), 0);
  vec4 prm = u_prm;
  prm.y *= step(1.0, st.w);
  float al = max(s.a, 1e-4);
  vec3 src = s.rgb / al;
  vec3 bl = texture(u_blur, uv).rgb / al;
  vec3 c = glamSkinPixel(src, bl, mask, zh, zc, st.xyz, prm, u_ch, u_tint);
  o = vec4(c * s.a, s.a);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  const A = new Scratch(gl, 0.5), B = new Scratch(gl, 0.5);
  let stats: Target | null = null;
  let bil: Program | null = null;
  let stp: Program | null = null;
  let fin: Program | null = null;
  const sv = new Int32Array(64);
  SKIN_SAMPLES.slice(0, 64).forEach((v, i) => (sv[i] = v));

  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<SkinPayload>(f);
      const skin = d?.p.skin ?? null;
      const contour = d?.p.contour ?? 0, hl = d?.p.highlight ?? null;
      const am = d?.amount ?? 0;
      const active = d && ((skin && (skin.smooth > 0 || skin.even > 0 || skin.glow > 0)) || contour > 0 || (hl && hl.amount > 0));
      if (!d || !active) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      const smooth = skin ? Math.min(1, skin.smooth * am) : 0;
      const g = GlamGL.of(gl);
      const faceIn = { faces: d.p.faces, aspect, w: output.w, h: output.h, atlas: true };
      g.prepare(faceIn);
      const pts = g.pointsTexture(d.p.faces);

      // 1. blur
      let blurTex: WebGLTexture = input.tex;
      if (smooth > 0) {
        const boxH = Math.max(...d.p.faces.map((x) => x.box[3]));
        const rad = Math.max(1, Math.min(12, 0.006 * boxH * output.h * (0.6 + smooth)));
        const sig = 0.05 + 0.1 * smooth;
        bil ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + BILATERAL);
        const a = A.get(output.w, output.h), b = B.get(output.w, output.h);
        a.bind();
        bil.use().tex("u_src", 0, input.tex).f2("u_res", a.w, a.h).f2("u_dir", 1 / a.w, 0).f1("u_rad", rad).f1("u_sig", sig);
        ctx.fullscreen.draw();
        b.bind();
        bil.use().tex("u_src", 0, a.tex).f2("u_res", b.w, b.h).f2("u_dir", 0, 1 / b.h).f1("u_rad", rad).f1("u_sig", sig);
        ctx.fullscreen.draw();
        blurTex = b.tex;
      }

      // 2. stats (one pixel per face)
      stats ??= new Target(gl, 6, 1, true);
      stp ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + STATS);
      stats.bind();
      stp.use().tex("u_src", 0, input.tex).f2("u_res", 6, 1).tex("u_pts", 1, pts).i1("u_ns", Math.min(64, SKIN_SAMPLES.length));
      gl.uniform1iv(stp.loc("u_sv"), sv);
      partsUniforms(gl, stp, 2);
      ctx.fullscreen.draw();

      // 3. the colour step
      fin ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + GLAMSKIN_FINAL);
      output.bind();
      fin.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h).tex("u_blur", 1, blurTex).tex("u_stats", 2, stats.tex);
      const next = g.bind(fin, 3, faceIn);
      partsUniforms(gl, fin, next);
      const k = (v: number) => Math.min(1, Math.max(0, v * am));
      fin.f4("u_prm", smooth, skin ? k(skin.even) : 0, skin ? k(skin.glow) : 0, skin ? skin.keepTexture : 0.5);
      fin.f2("u_ch", k(contour), hl ? k(hl.amount) : 0);
      fin.f3("u_tint", hl?.color ? (hexToLin(hl.color) as [number, number, number]) : [1, 1, 1]).f1("u_body", skin?.body ? 1 : 0);
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      A.dispose();
      B.dispose();
      stats?.dispose();
      bil?.dispose();
      stp?.dispose();
      fin?.dispose();
    },
  };
}

registerPost({
  type: "glamskin",
  label: "Glam skin",
  kind: "pass",
  needs: ["parts"],
  params: GLAM_PARAMS,
  create,
});
