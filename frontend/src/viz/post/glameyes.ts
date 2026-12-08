/**
 * Glam eyes (Phase 25 Glam, SPEC §5.4): the iris recolour inside the iris circle (from the iris points) ∩ the eyelid
 * opening (meshDraw's opening target), so lids, lashes and the whites are never painted; nothing for closed eyes
 * (`EyesPayload.closed`). The pupil keeps its own darkness unless the style draws its own (heart / star / slit).
 *
 * Styles: tint (the eye's own light and shade, new hue), solid, ring (inner colour2 → outer colour), galaxy (a
 * nebula with stars in the iris's own coordinates), heart / star (the pupil's shape, in the head's tilt), slit,
 * glow (tint + emissive rim). `sparkle` places catchlights on the light side of the pose (a big and a small disc, and
 * a cross at high values); `brighten` lifts the eye WHITES only (the opening minus the irises, only where already
 * light) and takes some red out. The colour steps are glam/math/eyes.ts. Exact identity for "{}", no faces or amount 0.
 */
import { GlamGL } from "../../glam/face/gl";
import { GLSL_EYES_MATH, GLSL_FACE, GLSL_OKLAB } from "../../glam/face/glsl";
import { aspectOf, Blit, drawable, okOf } from "../../glam/face/passKit";
import { IRIS_STYLES, type EyesPayload } from "../../glam/types";
import { FULLSCREEN_VS, Program, type Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

export const GLAMEYES_FS = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_FACE}
${GLSL_EYES_MATH}
uniform vec2 u_iris; uniform vec3 u_c1; uniform vec3 u_c2;  // amount, style
uniform float u_sparkle; uniform float u_bright; uniform float u_closed[6]; uniform float u_phase;

float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) { vec2 d = p - vec2(0.25, 0.75); return sqrt(dot(d, d)) - 0.35355339; }
  vec2 a = p - vec2(0.0, 1.0); vec2 b = p - 0.5 * max(p.x + p.y, 0.0);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
float sdStar5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-0.809016994375, -0.587785252292);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

void main() {
  vec4 s = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  vec4 M = meshPx();
  int f = int(M.b + 0.5) - 1;
  if (f < 0) { o = s; return; }
  float eyeOpen = smoothstep(0.15, 0.6, openPx(uv).g);
  if (eyeOpen < 0.002) { o = s; return; }
  vec2 P = isoOf(uv);
  float al = max(s.a, 1e-4);
  vec3 col = s.rgb / al;
  vec3 lab = toOk(col);
  vec4 basis = FT(FT_BASIS, f); vec4 light = FT(FT_LIGHT, f);
  float closed = u_closed[f];
  float spark = 0.0;
  float minD = 9.0;
  int style = int(u_iris.y + 0.5);
  for (int e = 0; e < 2; e++) {
    vec4 ir = FT(e == 0 ? FT_IRIS_R : FT_IRIS_L, f);
    float r = max(ir.z, 1e-4);
    vec2 d = P - ir.xy;
    float dist = length(d) / r;
    minD = min(minD, dist);
    if (dist > 1.5) continue;
    vec2 q = vec2(dot(d, basis.zw), dot(d, basis.xy)) / r;   // iris coordinates, tilted with the head, y up
    float irisMask = (1.0 - smoothstep(0.9, 1.04, dist)) * eyeOpen * (1.0 - closed);
    float pk = glamPupilKeep(dist);
    float body = irisMask * (1.0 - pk);
    if (u_iris.x > 0.0 && irisMask > 0.0) {
      float k = sat1(u_iris.x);
      vec3 nl = lab;
      if (style == 0) nl = glamIrisTint(lab, u_c1, 1.0);
      else if (style == 1) nl = glamIrisSolid(lab, u_c1, 1.0);
      else if (style == 2) nl = glamIrisSolid(lab, mix(u_c2, u_c1, glamRingMix(dist)), 0.9);
      else if (style == 3) {
        float n = fbm(q * 2.5 + vec2(float(f) * 3.1, float(e) * 1.7) + u_phase * 0.2, 3);
        vec3 T = mix(u_c1, u_c2, smoothstep(0.25, 0.75, n));
        float star = step(0.965, hash21(floor(q * 26.0) + float(e) * 7.0 + float(f)));
        T = mix(T, vec3(0.95, 0.0, 0.0), star);
        nl = glamIrisSolid(lab, T, 0.95);
      }
      else if (style == 4 || style == 5) {
        vec3 irisT = glamIrisTint(lab, u_c2, 1.0);
        float sd = style == 4 ? sdHeart(q / 0.5 + vec2(0.0, 0.5)) * 0.5 : sdStar5(q, 0.5, 0.42);
        float shp = 1.0 - smoothstep(-0.03, 0.03, sd);
        nl = mix(irisT, glamIrisSolid(lab, u_c1, 1.0), shp * irisMask);
        body = irisMask;
      }
      else if (style == 6) {
        vec3 irisT = glamIrisTint(lab, u_c1, 1.0);
        float sl = (q.x / 0.13) * (q.x / 0.13) + (q.y / 0.92) * (q.y / 0.92);
        float slit = 1.0 - smoothstep(0.85, 1.1, sl);
        nl = mix(irisT, vec3(0.05, 0.0, 0.0), slit);
        body = irisMask;
      }
      else {
        nl = glamIrisTint(lab, u_c1, 1.0);
        float rim = smoothstep(0.55, 0.95, dist) * irisMask;
        nl.x += 0.12 * rim;
      }
      lab = mix(lab, nl, body * k);
    }
    // catchlights
    if (u_sparkle > 0.0 && closed < 0.5) {
      vec2 c1 = ir.xy + light.xy * (0.42 * r);
      vec2 c2 = ir.xy - light.xy * (0.35 * r);
      float a1 = 1.0 - smoothstep(0.1 * r, 0.17 * r, length(P - c1));
      float a2 = 1.0 - smoothstep(0.04 * r, 0.08 * r, length(P - c2));
      float crossv = 0.0;
      if (u_sparkle > 0.45) {
        vec2 ax = basis.zw * (0.5 * r); vec2 ay = basis.xy * (0.5 * r);
        float cd = min(sdSeg(P, c1 - ax, c1 + ax), sdSeg(P, c1 - ay, c1 + ay));
        crossv = (1.0 - smoothstep(0.004 * r, 0.02 * r, cd)) * smoothstep(0.45, 0.8, u_sparkle) * 0.7;
      }
      float inIris = (1.0 - smoothstep(0.95, 1.15, dist)) * eyeOpen;
      spark = max(spark, (a1 + 0.7 * a2 + crossv) * inIris * sat1(u_sparkle * 1.2));
    }
  }
  if (u_bright > 0.0) {
    float whites = eyeOpen * smoothstep(0.95, 1.2, minD);
    lab = glamWhitesLab(lab, u_bright, whites);
  }
  col = max(fromOk(lab), 0.0) + vec3(spark * 1.15);
  o = vec4(col * s.a, s.a);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  let prog: Program | null = null;
  const closed = new Float32Array(6);
  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<EyesPayload>(f);
      const eyes = d?.p.eyes;
      const am = d?.amount ?? 0;
      const irisAmt = Math.min(1, Math.max(0, (eyes?.iris?.amount ?? 0) * am));
      const sparkle = Math.min(1, Math.max(0, (eyes?.sparkle ?? 0) * am));
      const bright = Math.min(0.5, Math.max(0, (eyes?.brighten ?? 0) * am));
      if (!d || !eyes || irisAmt + sparkle + bright <= 0) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      const g = GlamGL.of(gl);
      const faceIn = { faces: d.p.faces, aspect, w: output.w, h: output.h };
      g.prepare(faceIn);
      prog ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + GLAMEYES_FS);
      output.bind();
      prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
      g.bind(prog, 1, faceIn);
      const iris = eyes.iris;
      const style = Math.max(0, iris ? IRIS_STYLES.indexOf(iris.style) : 0);
      const c1 = okOf(iris?.color, "#6aa5d8");
      prog.f2("u_iris", irisAmt, style).f3("u_c1", c1 as [number, number, number]);
      // colour2 defaults: ring/galaxy need a partner; heart/star take a lightened colour for the iris itself
      const c2 = iris?.color2 ? okOf(iris.color2, "#ffffff") : ([Math.min(1, c1[0] + (style === 2 ? -0.25 : 0.18)), c1[1] * 0.8, c1[2] * 0.8] as [number, number, number]);
      prog.f3("u_c2", c2 as [number, number, number]);
      prog.f1("u_sparkle", sparkle).f1("u_bright", bright).f1("u_phase", 0.35 * f.integral("rate"));
      closed.fill(0);
      d.p.closed.slice(0, 6).forEach((c, i) => (closed[i] = c ? 1 : 0));
      gl.uniform1fv(prog.loc("u_closed"), closed);
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      prog?.dispose();
    },
  };
}

registerPost({
  type: "glameyes",
  label: "Glam eyes",
  kind: "pass",
  params: GLAM_PARAMS,
  create,
});
