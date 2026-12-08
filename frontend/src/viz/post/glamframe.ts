/**
 * Glam frame (Phase 25, SPEC §5.4): `frameArt(kind)` drawn at the output's size with the payload's text (cached per
 * kind, colours, text and size) and laid over the photo. The "sticker-border" frame's art is a pastel pattern that
 * this pass shows only where the person isn't: it adds the white die-cut outline (a dilation of the parts map's
 * person mask) and a soft shadow itself. Without a parts map it makes a rounded photo card instead.
 * Identity for "{}", an unknown frame or amount 0.
 */
import { frameArt } from "../../glam/art/frames";
import { GLSL_SRGB, uploadCanvas } from "../../glam/art/glx";
import { parsePayload } from "../../glam/payload";
import type { FramePayload } from "../../glam/types";
import { GLSL_AUXST, GLSL_PARTS, partsUniforms } from "../edit/clipAux";
import { GLAM_PARAMS, identityPass } from "./glamparams";
import { simplePass } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";
import type { FrameInput } from "../layers/registry";
import type { Target } from "../gl/core";

const SRC = `
precision highp sampler2D;
${GLSL_AUXST}
${GLSL_PARTS}
${GLSL_SRGB}
uniform sampler2D u_frame;
uniform float u_amount; uniform float u_mode; uniform float u_ring;
vec4 frameAt(vec2 p) {
  vec4 f = texture(u_frame, vec2(p.x, 1.0 - p.y));
  vec3 c = f.a > 0.0 ? f.rgb / f.a : vec3(0.0);
  return vec4(srgb2lin(clamp(c, 0.0, 1.0)) * f.a, f.a);
}
// The person: the parts map's, or a rounded card when there is no map.
float personM(vec2 p) {
  if (u_hasParts > 0.5) return personAt(p);
  float inset = 0.07 * min(u_res.x, u_res.y);
  float d = sdRoundBox((p - 0.5) * u_res, 0.5 * u_res - inset, inset * 0.9);
  return 1.0 - smoothstep(-1.0, 1.0, d);
}
void main() {
  vec4 s = texture(u_src, uv);
  vec4 f = frameAt(uv);
  float k = clamp(u_amount, 0.0, 1.0);
  if (u_mode < 0.5) {
    o = s * (1.0 - f.a * k) + vec4(f.rgb, f.a) * k;
    return;
  }
  // Sticker border: dilate the person for the white outline, and again (offset down) for a soft shadow.
  vec2 px = 1.0 / u_res;
  float person = personM(uv);
  float dil = person, dilBig = person;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 0.3926991;
    vec2 d = vec2(cos(a), sin(a));
    dil = max(dil, personM(uv + d * u_ring * px));
    dil = max(dil, personM(uv + d * u_ring * 0.5 * px));
    dilBig = max(dilBig, personM(uv + d * u_ring * 2.2 * px + vec2(0.0, -u_ring * 0.9) * px));
  }
  float body = smoothstep(0.35, 0.65, person);
  float outline = smoothstep(0.25, 0.65, dil) * (1.0 - body);
  float shadow = smoothstep(0.1, 0.9, dilBig) * 0.22;
  vec3 bg = f.rgb * (1.0 - shadow);
  vec3 cutout = mix(bg, vec3(1.0), outline);
  vec3 res = mix(cutout, s.rgb, body);
  o = mix(s, vec4(res, 1.0), k);
}`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const copy = identityPass(ctx);
  const cache = new Map<string, WebGLTexture>();

  function frameTexture(p: FramePayload, w: number, h: number): WebGLTexture | null {
    const art = frameArt(p.frame.kind);
    if (!art) return null;
    const colors = art.defaults.map((d, i) => p.frame.colors?.[i] ?? d);
    const key = `${art.id}|${colors.join(",")}|${p.text}|${w}x${h}`;
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const canvas = new OffscreenCanvas(w, h);
    art.draw(canvas.getContext("2d") as OffscreenCanvasRenderingContext2D, w, h, colors, p.text);
    const t = uploadCanvas(gl, canvas, false);
    cache.set(key, t);
    if (cache.size > 3) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        gl.deleteTexture(cache.get(oldest) as WebGLTexture);
        cache.delete(oldest);
      }
    }
    return t;
  }

  let current: FramePayload | null = null;
  let currentTex: WebGLTexture | null = null;
  const pass = simplePass(ctx, SRC, (prog, f, w, h) => {
    prog.tex("u_frame", 1, currentTex);
    partsUniforms(gl, prog, 2);
    prog.f1("u_amount", Number(f.params.amount ?? 1)).f1("u_mode", current?.frame.kind === "sticker-border" ? 1 : 0).f1("u_ring", Math.max(2, 0.012 * Math.min(w, h)));
  });

  return {
    render(input: Target, output: Target, f: FrameInput) {
      const p = parsePayload<FramePayload>(String(f.params.layer ?? "{}"));
      const amount = Number(f.params.amount ?? 1);
      if (!p || !p.frame || !(amount > 0)) {
        copy.render(input, output, f);
        return;
      }
      const tex = frameTexture(p, output.w, output.h);
      if (!tex) {
        copy.render(input, output, f);
        return;
      }
      current = p;
      currentTex = tex;
      pass.render(input, output, f);
    },
    dispose() {
      for (const t of cache.values()) gl.deleteTexture(t);
      cache.clear();
      pass.dispose();
      copy.dispose();
    },
  };
}

registerPost({
  type: "glamframe",
  label: "Glam frame",
  kind: "pass",
  needs: ["parts"],
  params: GLAM_PARAMS,
  create,
});
