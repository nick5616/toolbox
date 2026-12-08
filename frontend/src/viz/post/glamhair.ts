/**
 * Glam hair (Phase 25 Glam, SPEC §5.4): recolours the parts map's hair class in OKLab, keeping the hair's own light
 * and shade (glam/math/hair.ts `hairLab`: L moves by a capped fraction, never reversing the order of two pixels'
 * luminance; (a, b) go to the target's chroma, less on dark pixels).
 *
 * - The hair mask is refined on the photo (a 3 × 3 joint-bilateral-ish average of the class map weighted by colour
 *   similarity), then sharpened.
 * - Only hair near a chosen face is touched (head-space distance ≤ 2.6 face heights, faded from 1.6).
 * - ombre / roots run along the head's up axis from the roots (hairline) to the ends (≈ chin level) in face heights
 *   (`hairU`); rainbow and galaxy are procedural in head space; highlights are strands along the up axis (the spec
 *   said the structure tensor; the head's up axis is the same flow for upright hair and much cheaper); shine is a
 *   streaky sheen band whose height is fixed in head space (anisotropic along the strands).
 * Exact identity for "{}", no faces, amount 0 with no shine, or no parts map (no hair class = nothing to colour).
 */
import { GlamGL } from "../../glam/face/gl";
import { GLSL_FACE, GLSL_HAIR_MATH, GLSL_OKLAB } from "../../glam/face/glsl";
import { aspectOf, Blit, drawable, okOf } from "../../glam/face/passKit";
import type { HairPayload } from "../../glam/types";
import { GLSL_AUXST, GLSL_PARTS, partsUniforms } from "../edit/clipAux";
import { FULLSCREEN_VS, Program, type Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

export const HAIR_STYLE_CODE = { solid: 0, ombre: 1, rainbow: 2, highlights: 3, roots: 4, galaxy: 5 } as const;

export const GLAMHAIR_FS = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_AUXST}
${GLSL_PARTS}
${GLSL_FACE}
${GLSL_HAIR_MATH}
uniform vec3 u_c1; uniform vec3 u_c2; uniform int u_style; uniform float u_amt; uniform float u_shine; uniform float u_drift;

float refinedHair(vec2 p, vec3 c0) {
  float acc = hairAt(p); float ws = 1.0;
  vec2 px = 1.5 / u_res;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    vec2 q = p + vec2(cos(a), sin(a)) * px;
    vec3 cn = texture(u_src, q).rgb;
    vec3 dd = sqrt(max(cn, 0.0)) - sqrt(max(c0, 0.0));
    float w = exp(-dot(dd, dd) / 0.02);
    acc += hairAt(q) * w; ws += w;
  }
  return acc / ws;
}

void main() {
  vec4 s = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  if (u_hasParts < 0.5) { o = s; return; }
  float h0 = hairAt(uv);
  float hm = smoothstep(0.3, 0.7, refinedHair(uv, s.rgb));
  if (hm < 0.002) { o = s; return; }
  vec2 P = isoOf(uv);
  int bf = -1; float bs = 1e9; vec2 bh = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    if (i >= u_nf) break;
    vec2 h = headSpace(P, i);
    float sc = length(h * vec2(1.0, 0.8));
    if (sc < bs) { bs = sc; bf = i; bh = h; }
  }
  if (bf < 0) { o = s; return; }
  float fw = 1.0 - smoothstep(1.6, 2.6, bs);
  float W = hm * fw;
  if (W < 0.002) { o = s; return; }
  float al = max(s.a, 1e-4);
  vec3 lab = toOk(s.rgb / al);
  float x = bh.x; float t = bh.y;
  float u = glamHairU(t);
  float sw = 1.0;
  vec3 T = u_c1;
  float seed = float(bf) * 3.7;
  if (u_style == 1) T = mix(u_c1, u_c2, smoothstep(0.0, 1.0, u));
  else if (u_style == 2) T = glamRainbow(x, t);
  else if (u_style == 3) {
    float n = vnoise(vec2(x * 70.0 + 3.0 * vnoise(vec2(x * 9.0, t * 3.0)), t * 4.0 + seed));
    sw = smoothstep(0.62, 0.8, n);
  } else if (u_style == 4) sw = glamRootsWeight(u);
  else if (u_style == 5) {
    float n = fbm(vec2(x, t) * 3.2 + vec2(seed + u_drift, u_drift * 0.6), 4);
    T = mix(u_c1, u_c2, smoothstep(0.25, 0.75, n));
    vec2 cell = floor(vec2(x, t) * 95.0);
    float star = step(0.985, hash21(cell + seed));
    T = mix(T, vec3(0.97, 0.0, 0.0), star);
  }
  float k = W * sat1(u_amt) * sw;
  vec3 nl = mix(lab, glamHairLab(lab, T), k);
  if (u_shine > 0.0) {
    float streak = 0.55 + 0.45 * vnoise(vec2(x * 140.0, t * 6.0 + seed));
    nl = glamHairShine(nl, u_shine, glamShineBand(t) * W * streak);
  }
  o = vec4(max(fromOk(nl), 0.0) * s.a, s.a);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  let prog: Program | null = null;
  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<HairPayload>(f);
      const hair = d?.p.hair;
      if (!d || !hair || (hair.amount * d.amount <= 0 && hair.shine * d.amount <= 0)) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      prog ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + GLAMHAIR_FS);
      output.bind();
      prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
      const g = GlamGL.of(gl);
      const next = g.bindFeatures(prog, 1, d.p.faces, aspect);
      partsUniforms(gl, prog, next);
      const c1 = okOf(hair.color, "#a05a2c");
      prog.f3("u_c1", c1 as [number, number, number]).f3("u_c2", okOf(hair.color2 ?? (hair.style === "galaxy" ? "#3b1c7a" : hair.color), "#3b1c7a") as [number, number, number]);
      prog.i1("u_style", HAIR_STYLE_CODE[hair.style] ?? 0).f1("u_amt", Math.min(1, hair.amount * d.amount)).f1("u_shine", Math.min(1, hair.shine * d.amount));
      prog.f1("u_drift", 0.03 * f.integral("rate"));
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      prog?.dispose();
    },
  };
}

registerPost({
  type: "glamhair",
  label: "Glam hair",
  kind: "pass",
  needs: ["parts"],
  params: GLAM_PARAMS,
  create,
});
