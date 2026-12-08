/**
 * Glam paint (Phase 25 Glam, SPEC §5.4): each PaintItem's design (glam/art/paint, drawn by our own code in canonical
 * face UV) is looked up through meshDraw's per-pixel canonical UV, so a design sits on the face whatever the pose.
 * The eye and mouth openings are left alone. Finishes (glam/math/paint.ts is the reference):
 *  - matte: the design over the skin, keeping a third of the skin's own shading;
 *  - shimmer: matte plus seeded glints that twinkle with `f.integral("rate")`;
 *  - glitter: the design softly there, plus seeded flakes (cells of the canonical UV) of varying brightness;
 *  - neon: the design with an emissive glow (a blurred copy of its colour added on top).
 * Items draw in order (≤ 6). An exact identity for "{}", no faces, amount 0 or no known designs.
 */
import { GlamGL } from "../../glam/face/gl";
import { GLSL_FACE, GLSL_OKLAB, GLSL_PAINT_MATH } from "../../glam/face/glsl";
import { MAX_PAINT_ITEMS, paintAtlasTexture } from "../../glam/face/paintAtlas";
import { aspectOf, Blit, drawable } from "../../glam/face/passKit";
import { PAINT_FINISHES, type PaintPayload } from "../../glam/types";
import { FULLSCREEN_VS, Program, type Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

const ART_SAMPLERS = Array.from({ length: MAX_PAINT_ITEMS }, (_, i) => `uniform sampler2D u_art${i};`).join(" ");
const ART_FETCH = Array.from({ length: MAX_PAINT_ITEMS }, (_, i) => `if (i == ${i}) return texture(u_art${i}, vec2(c.x, 1.0 - c.y));`).join(" ");

export const GLAMPAINT_FS = `
precision highp sampler2D;
${GLSL_OKLAB}
${GLSL_FACE}
${GLSL_PAINT_MATH}
${ART_SAMPLERS}
uniform int u_ni; uniform vec4 u_pc[${MAX_PAINT_ITEMS}];   // opacity, finish, seed, 0
uniform float u_phase;
vec4 artAt(int i, vec2 c) { ${ART_FETCH} return vec4(0.0); }
vec3 srgbToLin(vec3 c) { return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }

void main() {
  vec4 s = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0);
  vec4 M = meshPx();
  int f = int(M.b + 0.5) - 1;
  if (f < 0) { o = s; return; }
  vec2 cuv = M.rg;
  vec4 op = openPx(uv);
  float excl = (1.0 - smoothstep(0.2, 0.8, op.g)) * (1.0 - smoothstep(0.35, 0.65, op.r));
  float al = max(s.a, 1e-4);
  vec3 col = s.rgb / al;
  for (int i = 0; i < ${MAX_PAINT_ITEMS}; i++) {
    if (i >= u_ni) break;
    vec4 a = artAt(i, cuv);
    vec4 prm = u_pc[i];
    int fin = int(prm.y + 0.5);
    float seed = prm.z + float(f) * 1.37;
    float opa = prm.x * excl;
    vec3 lin = srgbToLin(a.rgb);
    if (fin == 3) {
      // neon: a blurred copy of the design's own colour, added
      vec3 g = vec3(0.0); float ga = 0.0;
      for (int k = 0; k < 8; k++) {
        float an = float(k) * 0.7853982;
        vec2 r1 = vec2(cos(an), sin(an));
        vec4 g1 = artAt(i, cuv + r1 * 0.012); vec4 g2 = artAt(i, cuv + r1 * 0.028);
        g += srgbToLin(g1.rgb) * g1.a + srgbToLin(g2.rgb) * g2.a * 0.7; ga += g1.a + g2.a * 0.7;
      }
      vec3 glow = g / 8.0;
      col = glamPaintMatte(col, lin * 1.35, a.a, opa);
      col += glow * 0.9 * opa;
    } else if (fin == 2) {
      col = glamPaintMatte(col, lin, a.a * 0.55, opa);
      float fl = glamGlitterFlake(floor(cuv * 180.0), seed, u_phase);
      float fc = a.a * step(0.001, fl) * opa;
      col = mix(col, mix(lin, vec3(1.0), 0.35) * fl, clamp(fc, 0.0, 1.0));
    } else {
      col = glamPaintMatte(col, lin, a.a, opa);
      if (fin == 1) {
        float gt = glamShimmerGlint(floor(cuv * 210.0), seed, u_phase) * a.a * opa;
        col += vec3(1.0) * gt * 0.5;
      }
    }
  }
  o = vec4(max(col, 0.0) * s.a, s.a);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  let prog: Program | null = null;
  const pc = new Float32Array(MAX_PAINT_ITEMS * 4);
  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<PaintPayload>(f);
      const items = (d?.p.paint ?? []).slice(0, MAX_PAINT_ITEMS);
      if (!d || items.length === 0) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      const g = GlamGL.of(gl);
      const faceIn = { faces: d.p.faces, aspect, w: output.w, h: output.h };
      g.prepare(faceIn);
      // Textures first (a canvas upload must not happen between program use and the draw).
      const texs: Array<{ tex: WebGLTexture; item: (typeof items)[number] }> = [];
      for (const item of items) {
        const tex = paintAtlasTexture(gl, item);
        if (tex) texs.push({ tex, item });
      }
      if (texs.length === 0) {
        blit.draw(input, output);
        return;
      }
      prog ??= new Program(gl, FULLSCREEN_VS, PASS_HEAD + GLAMPAINT_FS);
      output.bind();
      prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
      const next = g.bind(prog, 1, faceIn);
      pc.fill(0);
      texs.forEach(({ tex, item }, i) => {
        prog?.tex(`u_art${i}`, next + i, tex);
        pc.set([Math.min(1, Math.max(0, item.opacity * d.amount)), Math.max(0, PAINT_FINISHES.indexOf(item.finish)), (item.seed ?? 0) % 997, 0], i * 4);
      });
      gl.uniform4fv(prog.loc("u_pc"), pc);
      prog.i1("u_ni", texs.length).f1("u_phase", 0.35 * f.integral("rate"));
      gl.activeTexture(gl.TEXTURE0);
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      prog?.dispose();
    },
  };
}

registerPost({
  type: "glampaint",
  label: "Glam paint",
  kind: "pass",
  params: GLAM_PARAMS,
  create,
});
