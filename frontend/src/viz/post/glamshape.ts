/**
 * Glam shape (Phase 25 Glam, SPEC §5.3/§5.4): the face warps. The payload's warps (glam/face/warp.ts) form one
 * displacement field D; the pass solves the inverse map per pixel with 3 fixed-point iterations (s ← x − D(s)) and
 * samples the photo there. Mirror (ShapePayload.mirror) reflects the dropped half of a face from the kept half,
 * inside the face box (faded out to 1.45 × it). An exact identity for "{}", no faces, amount 0 or nothing to move.
 *
 * Amount scales every warp's strength and wobble depth. Wobble ("jelly") uses `f.integral("rate")` as its clock.
 * Mirror sides are as the viewer sees the picture: keep "left" keeps the image's left half.
 */
import { MAX_FACES } from "../../glam/face/features";
import { Blit, aspectOf, drawable } from "../../glam/face/passKit";
import { RADIAL_FLAT, WOBBLE_K_PULL, WOBBLE_K_RADIAL, WOBBLE_RAD_PER_SEC } from "../../glam/face/warp";
import type { ShapePayload } from "../../glam/types";
import { FULLSCREEN_VS, Program, type Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

export const MAX_SHAPE_WARPS = MAX_FACES * 24;

export const GLAMSHAPE_FS = `${PASS_HEAD}
uniform sampler2D u_warps; uniform int u_nw; uniform float u_aspect; uniform float u_wphase;
uniform int u_nm; uniform vec4 u_mp[${MAX_FACES}]; uniform vec4 u_mb[${MAX_FACES}]; uniform float u_mk[${MAX_FACES}]; uniform float u_mamt;

vec2 isoPos() { return vec2(uv.x * u_aspect, 1.0 - uv.y); }
vec2 dispAt(vec2 p) {
  vec2 d = vec2(0.0);
  for (int i = 0; i < ${MAX_SHAPE_WARPS}; i++) {
    if (i >= u_nw) break;
    vec4 a = texelFetch(u_warps, ivec2(0, i), 0);
    vec4 b = texelFetch(u_warps, ivec2(1, i), 0);
    vec2 v = p - a.xy;
    float q = dot(v, v) / (a.z * a.z);
    if (q >= 1.0) continue;
    bool radial = dot(b.xy, b.xy) < 0.25;
    float f = 1.0 - q; f = f * f * f;
    if (radial) f = 1.0 - smoothstep(${RADIAL_FLAT.toFixed(3)}, 1.0, sqrt(q));
    float k = radial ? ${WOBBLE_K_RADIAL.toFixed(3)} : ${WOBBLE_K_PULL.toFixed(3)};
    float s = a.w + b.w * k * (sin(b.z + u_wphase) - sin(b.z));
    d += radial ? v * (s * f) : b.xy * (s * a.z * f);
  }
  return d;
}

void main() {
  vec2 x = isoPos();
  vec2 s = x;
  if (u_nw > 0) { for (int it = 0; it < 3; it++) s = x - dispAt(s); }
  vec4 col = texture(u_src, vec2(s.x / u_aspect, 1.0 - s.y));
  float wsum = 0.0;
  for (int i = 0; i < ${MAX_FACES}; i++) {
    if (i >= u_nm) break;
    vec4 mp = u_mp[i]; vec4 mb = u_mb[i];
    float dd = dot(s - mp.xy, mp.zw);
    float dropped = u_mk[i] * dd > 0.0 ? 1.0 : 0.0;
    vec2 r = abs(s - mb.xy) / max(mb.zw, vec2(1e-4));
    float w = (1.0 - smoothstep(1.0, 1.45, max(r.x, r.y))) * dropped * u_mamt;
    if (w <= 0.0) continue;
    wsum += w;
    vec2 q = s - 2.0 * dd * mp.zw;
    col = mix(col, texture(u_src, vec2(q.x / u_aspect, 1.0 - q.y)), w);
  }
  o = (s == x && wsum == 0.0) ? texelFetch(u_src, ivec2(gl_FragCoord.xy), 0) : col;
}
`;

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const blit = new Blit(ctx);
  let prog: Program | null = null;
  let tex: WebGLTexture | null = null;
  let texKey = "";
  let nw = 0;
  const mp = new Float32Array(MAX_FACES * 4), mb = new Float32Array(MAX_FACES * 4), mk = new Float32Array(MAX_FACES);

  const upload = (p: ShapePayload, amount: number, key: string): void => {
    if (key === texKey) return;
    const list = p.warps.flat().slice(0, MAX_SHAPE_WARPS);
    const data = new Float32Array(Math.max(1, list.length) * 8);
    list.forEach((w, i) => {
      data.set([w.c[0], w.c[1], w.r, w.s * amount, w.kind === "pull" ? w.d[0] : 0, w.kind === "pull" ? w.d[1] : 0, w.ph, w.wob * amount], i * 8);
    });
    tex ??= gl.createTexture() as WebGLTexture;
    const prev = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 2, Math.max(1, list.length), 0, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, prev);
    texKey = key;
    nw = list.length;
  };

  return {
    render(input: Target, output: Target, f: FrameInput) {
      const d = drawable<ShapePayload>(f);
      const mirrors = d ? d.p.mirror.map((m, i) => (m ? { m, i } : null)).filter((e): e is { m: NonNullable<ShapePayload["mirror"][number]>; i: number } => e !== null && e.i < MAX_FACES) : [];
      if (!d || (d.p.warps.every((w) => w.length === 0) && mirrors.length === 0)) {
        blit.draw(input, output);
        return;
      }
      const aspect = aspectOf(d.p);
      const layer = typeof f.params.layer === "string" ? f.params.layer : "";
      upload(d.p, d.amount, `${d.amount}|${layer}`);
      mirrors.forEach(({ m, i }, k) => {
        // n points towards the image's right; keep "left" keeps the image-left half, so the right half (dd > 0) is dropped.
        let nx = m.n[0], ny = m.n[1];
        if (nx < 0 || (nx === 0 && ny < 0)) {
          nx = -nx;
          ny = -ny;
        }
        mp.set([m.p[0], m.p[1], nx, ny], k * 4);
        const box = d.p.faces[i]?.box ?? [0, 0, 1, 1];
        mb.set([(box[0] + box[2] / 2) * aspect, box[1] + box[3] / 2, (box[2] * aspect) / 2, box[3] / 2], k * 4);
        mk[k] = m.keep === "left" ? 1 : -1;
      });
      prog ??= new Program(gl, FULLSCREEN_VS, GLAMSHAPE_FS);
      output.bind();
      prog.use().tex("u_src", 0, input.tex).f2("u_res", output.w, output.h);
      prog.tex("u_warps", 1, tex).i1("u_nw", nw).f1("u_aspect", aspect).f1("u_wphase", WOBBLE_RAD_PER_SEC * f.integral("rate"));
      prog.i1("u_nm", mirrors.length).f1("u_mamt", Math.min(1, d.amount));
      gl.uniform4fv(prog.loc("u_mp"), mp);
      gl.uniform4fv(prog.loc("u_mb"), mb);
      gl.uniform1fv(prog.loc("u_mk"), mk);
      gl.activeTexture(gl.TEXTURE0);
      ctx.fullscreen.draw();
    },
    dispose() {
      blit.dispose();
      prog?.dispose();
      if (tex) gl.deleteTexture(tex);
    },
  };
}

registerPost({
  type: "glamshape",
  label: "Glam shape",
  kind: "pass",
  params: GLAM_PARAMS,
  create,
});
