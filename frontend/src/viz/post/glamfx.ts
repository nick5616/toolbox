/**
 * Glam sparkles (Phase 25, SPEC §5.4): particles (sparkles, hearts, stars, petals, snow, confetti, bubbles, bokeh,
 * embers, leaves, butterflies, glitter dust, rainbow, lasers) from emitters (screen, around the head, the mouth, the
 * eyes, the photo's highlights, the cheeks), and light kinds over the whole picture (light leak, halation, haze, lens
 * flare, film dust, flash). Placement is `glam/art/fx/system.ts` (pure, seeded, a function of the motion phase
 * `f.integral("rate")`; a still is a frozen moment); shapes are GLSL SDFs (`glam/art/fx/shapes.glsl.ts`).
 *
 * Light kinds: the repo's halation / light-leak / glow posts keep their GLSL private, so these are small
 * single-pass versions of the same ideas (a bright-pass spiral blur, drifting soft blobs) rather than copies.
 */
import { particleGlsl } from "../../glam/art/fx";
import { particlesFor, slotCount } from "../../glam/art/fx/system";
import { InstancedQuads } from "../../glam/art/glx";
import { hashN, parseHex, rng } from "../../glam/art/kit";
import { faceGeometry, faceHeightIso, headCentreIso, mouthIso, eyesIso, cheeksIso, type FaceGeo } from "../../glam/face/anchors";
import { parsePayload } from "../../glam/payload";
import { LIGHT_FX, type FxItem, type FxKind, type FxPayload, type PassFace } from "../../glam/types";
import { FULLSCREEN_VS, Program, Target } from "../gl/core";
import type { FrameInput } from "../layers/registry";
import { GLAM_PARAMS, identityPass } from "./glamparams";
import { PASS_HEAD } from "./pass";
import { registerPost, type PostContext, type PostInstance } from "./registry";

// ---------------------------------------------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------------------------------------------

const PARTICLE_SHADE = `
uniform sampler2D u_src;
${particleGlsl()}
vec4 shade() {
  int id = int(v_ex.y + 0.5);
  float style = v_ex.w;
  vec2 p = v_p;
  float px = max(min(v_half.x, v_half.y), 1.0);
  float gate = 1.0;
  if (v_uv.x > 0.5) {
    float l = luma(textureLod(u_src, v_cuv, 0.0).rgb);
    gate = smoothstep(0.3, 0.75, l);
  }
  vec3 col = v_col.rgb;
  float a;
  if (style < 0.5) {
    a = aaFill(shapeSdf(id, p) * px);
    col = mix(col, vec3(1.0), 0.18 * smoothstep(0.2, -0.8, p.y));
  } else if (style < 1.5) {
    float r = length(p);
    float rim = 1.0 - smoothstep(0.0, 0.2, abs(r - 0.86));
    float body = 0.1 * (1.0 - smoothstep(0.8, 1.0, r));
    float glint = smoothstep(0.32, 0.0, length(p - vec2(-0.38, -0.4)));
    a = clamp(rim * 0.85 + body + glint, 0.0, 1.0) * (1.0 - smoothstep(0.98, 1.06, r));
    col = mix(col, vec3(1.0), 0.25 + glint * 0.5);
  } else if (style < 2.5) {
    float d = shapeSdf(id, p);
    a = (1.0 - smoothstep(-0.4, 0.04, d)) * 0.6 + (1.0 - smoothstep(0.0, 0.12, abs(d + 0.05))) * 0.4;
    a *= 1.0 - smoothstep(0.0, 0.5, d);
  } else if (style < 3.5) {
    float d = shapeSdf(id, p);
    float core = aaFill(d * px);
    float halo = exp(-max(d, 0.0) * 3.4) * (1.0 - core) * 0.55;
    a = clamp(core + halo, 0.0, 1.0);
    col = mix(col, vec3(1.0), 0.65 * smoothstep(0.1, -0.5, d));
  } else {
    float t = abs(p.y);
    float along = 1.0 - smoothstep(0.85, 1.0, abs(p.x));
    float body = pow(1.0 - smoothstep(0.0, 1.0, t), 2.0);
    float core = 1.0 - smoothstep(0.0, 0.3, t);
    a = clamp(body * 0.8 + core, 0.0, 1.0) * along;
    col = mix(col, vec3(1.0), core * 0.85);
  }
  a *= v_col.a * gate;
  return vec4(col * a, a);
}`;

// ---------------------------------------------------------------------------------------------------------------
// Light kinds
// ---------------------------------------------------------------------------------------------------------------

const LIGHT = `
uniform float u_kind; uniform float u_k; uniform float u_size; uniform float u_time; uniform float u_seed;
uniform vec3 u_c0; uniform vec3 u_c1; uniform vec2 u_pos;
void main() {
  vec4 s = texture(u_src, uv);
  float aspect = u_res.x / u_res.y;
  vec3 res = s.rgb;
  if (u_kind < 0.5) {
    // light leak: soft coloured blobs drifting in from the edges, screen-blended
    float acc = 0.0; vec3 tint = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float ph = hash11(u_seed * 7.0 + fi * 13.0) * 6.2831853;
      vec2 ctr = vec2(0.5 + 0.62 * sin(u_time * (0.31 + 0.11 * fi) + ph), 0.5 + 0.62 * cos(u_time * (0.23 + 0.09 * fi) + ph * 1.7));
      float r = (0.24 + 0.09 * fi) * u_size;
      vec2 d = (uv - ctr) * vec2(aspect, 1.0);
      float g = exp(-dot(d, d) / (r * r));
      acc += g; tint += g * mix(u_c0, u_c1, fi * 0.5);
    }
    vec3 leak = acc > 0.0 ? tint / acc * clamp(acc * 0.7, 0.0, 1.0) * u_k : vec3(0.0);
    res = s.rgb + leak - s.rgb * min(leak, vec3(1.0));
  } else if (u_kind < 1.5) {
    // halation: the film glow around bright areas (a spiral of taps over the bright pass)
    float R = 0.045 * u_size;
    vec3 glow = vec3(0.0); float wsum = 0.0;
    for (int i = 0; i < 28; i++) {
      float fi = float(i);
      float rr = sqrt((fi + 0.5) / 28.0);
      float a = fi * 2.3999632;
      vec2 o = vec2(cos(a), sin(a)) * rr * R * vec2(1.0 / aspect, 1.0);
      vec3 c = texture(u_src, uv + o).rgb;
      float m = max(c.r, max(c.g, c.b));
      float w = 1.0 - rr * 0.6;
      glow += c * max(0.0, m - 0.6) / max(m, 1e-4) * w;
      wsum += w;
    }
    glow /= wsum;
    res = s.rgb + glow * u_c0 * 1.7 * u_k;
  } else if (u_kind < 2.5) {
    // haze: a pastel veil that lifts the blacks, thicker towards the bottom, with slow low-frequency variation
    float n = fbm(vec2(uv.x * aspect, uv.y) * 2.4 + u_seed + u_time * 0.05, 3);
    vec3 veil = mix(u_c0, u_c1, clamp(uv.y + (n - 0.5) * 0.6, 0.0, 1.0));
    float k = u_k * (0.55 + 0.35 * n);
    res = mix(s.rgb, s.rgb * 0.82 + veil * 0.42, clamp(k, 0.0, 1.0));
  } else if (u_kind < 3.5) {
    // lens flare: a bright source, a streak, and ghosts along the line through the picture's centre
    vec2 q = vec2(uv.x * aspect, uv.y);
    vec2 P = vec2(u_pos.x * aspect, u_pos.y);
    vec2 C = vec2(0.5 * aspect, 0.5);
    vec2 axis = C - P;
    vec3 add = vec3(0.0);
    float d0 = length(q - P);
    add += mix(u_c0, vec3(1.0), 0.5) * exp(-d0 * 18.0 / u_size) * 0.9;
    add += u_c0 * exp(-d0 * 4.0 / u_size) * 0.25;
    add += u_c1 * exp(-abs(q.y - P.y) * 70.0) * exp(-abs(q.x - P.x) * 2.4) * 0.45;
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float t = 0.35 + fi * 0.42;
      vec2 G = P + axis * t;
      float r = (0.035 + 0.02 * hash11(fi + 3.0)) * u_size;
      float d = length(q - G);
      float ring = exp(-pow((d - r) / (r * 0.28), 2.0));
      float fill = exp(-pow(d / (r * 1.2), 2.0)) * 0.35;
      add += mix(u_c0, u_c1, fract(fi * 0.37)) * (ring * 0.45 + fill) * (0.6 + 0.4 * hash11(fi * 5.0 + u_seed));
    }
    res = s.rgb + add * u_k * 0.9;
  } else if (u_kind < 4.5) {
    // film dust: bright specks and dark ones that jump a few times a second, a little vignette-free grain
    vec2 q = vec2(uv.x * aspect, uv.y);
    float step_ = floor(u_time * 6.0);
    float dustLight = 0.0, dustDark = 0.0;
    for (int l = 0; l < 2; l++) {
      float scale = l == 0 ? 90.0 : 190.0;
      vec2 g = q * scale + hash22(vec2(step_, float(l) + u_seed)) * 40.0;
      vec2 cell = floor(g);
      vec2 f = fract(g) - 0.5;
      float h = hash21(cell + vec2(u_seed * 3.0, float(l) * 17.0));
      vec2 off = (hash22(cell) - 0.5) * 0.5;
      float d = length(f - off);
      float sz = (0.08 + 0.2 * hash21(cell + 7.0)) * u_size;
      float spot = smoothstep(sz, sz * 0.4, d);
      dustLight += spot * step(0.985, h);
      dustDark += spot * step(0.972, h) * (1.0 - step(0.985, h));
    }
    // a few hairs
    float hair = 0.0;
    {
      vec2 cell = floor(q * 14.0 + vec2(step_, 0.0));
      float h = hash21(cell + u_seed);
      vec2 f = fract(q * 14.0 + vec2(step_, 0.0));
      vec2 a = vec2(0.2 + 0.6 * hash21(cell + 1.0), 0.2 + 0.6 * hash21(cell + 2.0));
      vec2 b = a + (hash22(cell + 5.0) - 0.5) * 0.5;
      hair = step(0.95, h) * smoothstep(0.02, 0.005, sdSegment(f, a, b));
    }
    res = s.rgb * (1.0 - clamp(dustDark + hair * 0.8, 0.0, 1.0) * 0.55 * u_k) + vec3(clamp(dustLight, 0.0, 1.0)) * 0.7 * u_k;
  } else {
    // flash: a camera flash burst from a point, with a soft overall lift
    vec2 q = vec2(uv.x * aspect, uv.y);
    vec2 P = vec2(u_pos.x * aspect, u_pos.y);
    float d = length(q - P);
    vec3 burst = u_c0 * (exp(-d * 3.2 / u_size) * 0.55 + 0.05);
    res = s.rgb + burst * u_k * 0.7 - s.rgb * min(burst * u_k * 0.7, vec3(1.0)) * 0.3;
  }
  o = vec4(res, s.a);
}`;

const LIGHT_INDEX: Record<string, number> = { "light-leak": 0, halation: 1, haze: 2, "lens-flare": 3, "film-dust": 4, flash: 5 };
const LIGHT_DEFAULTS: Record<string, [string, string]> = {
  "light-leak": ["#ff8a3d", "#ff4fa8"],
  halation: ["#ff7a5a", "#ff7a5a"],
  haze: ["#ffd9ec", "#cfe4ff"],
  "lens-flare": ["#fff1c9", "#ffb3e6"],
  "film-dust": ["#ffffff", "#ffffff"],
  flash: ["#fff8ee", "#fff8ee"],
};

const srgbLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
function linearOf(hex: string): [number, number, number] {
  const c = parseHex(hex);
  return [srgbLin(c[0] / 255), srgbLin(c[1] / 255), srgbLin(c[2] / 255)];
}

/** Where a light kind's source sits (0..1, y up): at the item's emitter on a face, else a seeded spot top-right. */
export function lightSource(item: FxItem, geo: FaceGeo | null, seed: number): [number, number] {
  if (geo) {
    const a = geo.aspect;
    let p: [number, number] | null = null;
    switch (item.emit) {
      case "around-head": {
        const c = headCentreIso(geo);
        p = [c[0] + geo.up[0] * 0.6 * faceHeightIso(geo), c[1] + geo.up[1] * 0.6 * faceHeightIso(geo)];
        break;
      }
      case "mouth": p = [...mouthIso(geo)]; break;
      case "eyes": {
        const [e0, e1] = eyesIso(geo);
        p = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
        break;
      }
      case "cheeks": p = [...cheeksIso(geo)[0]]; break;
      default: break;
    }
    if (p) return [p[0] / a, 1 - p[1]];
  }
  const r = rng(hashN(seed, item.seed ?? 0, 91));
  return [0.62 + r() * 0.3, 0.68 + r() * 0.26];
}

// ---------------------------------------------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------------------------------------------

function create(ctx: PostContext): PostInstance {
  const gl = ctx.gl;
  const copy = identityPass(ctx);
  const quads = new InstancedQuads(gl, PARTICLE_SHADE, 1.6);
  const light = new Program(gl, FULLSCREEN_VS, PASS_HEAD + LIGHT);
  let tmpA: Target | null = null;
  let tmpB: Target | null = null;
  const geoCache = new Map<PassFace, FaceGeo>();

  const target = (cur: Target | null, w: number, h: number): Target => {
    if (!cur) return new Target(gl, w, h);
    cur.resize(w, h);
    return cur;
  };

  interface LightJob {
    item: FxItem;
    geo: FaceGeo | null;
  }

  function runLight(src: Target, dst: Target, j: LightJob, amount: number, s: number): void {
    const d = LIGHT_DEFAULTS[j.item.kind] ?? ["#ffffff", "#ffffff"];
    const c0 = linearOf(j.item.colors?.[0] ?? d[0]);
    const c1 = linearOf(j.item.colors?.[1] ?? j.item.colors?.[0] ?? d[1]);
    const pos = lightSource(j.item, j.geo, ctx.seed);
    dst.bind();
    light.use().tex("u_src", 0, src.tex).f2("u_res", dst.w, dst.h);
    light
      .f1("u_kind", LIGHT_INDEX[j.item.kind] ?? 0)
      .f1("u_k", j.item.amount * amount)
      .f1("u_size", j.item.size)
      .f1("u_time", s * j.item.speed)
      .f1("u_seed", (hashN(ctx.seed, j.item.seed ?? 0) % 1024) / 1024 * 50)
      .f3("u_c0", c0)
      .f3("u_c1", c1)
      .f2("u_pos", pos[0], pos[1]);
    ctx.fullscreen.draw();
  }

  return {
    render(input: Target, output: Target, f: FrameInput) {
      const p = parsePayload<FxPayload>(String(f.params.layer ?? "{}"));
      const amount = Number(f.params.amount ?? 1);
      if (!p || p.fx.length === 0 || !(amount > 0)) {
        copy.render(input, output, f);
        return;
      }
      const s = f.integral("rate");
      const w = output.w, h = output.h;
      const lights: LightJob[] = [];
      quads.begin();
      const alphaK = Math.min(1, amount);
      p.fx.forEach(({ face, item }, idx) => {
        const pf = face >= 0 ? p.faces[face] : undefined;
        let geo: FaceGeo | null = null;
        if (pf) {
          geo = geoCache.get(pf) ?? null;
          if (!geo) {
            geo = faceGeometry(pf, p.aspect);
            geoCache.set(pf, geo);
            if (geoCache.size > 64) geoCache.clear();
          }
        }
        if (LIGHT_FX.has(item.kind as FxKind)) {
          lights.push({ item, geo });
          return;
        }
        if (slotCount(item) === 0) return;
        for (const q of particlesFor(item, { aspect: p.aspect, seed: ctx.seed, geo, faceN: pf?.n ?? 0, itemIndex: idx }, s)) {
          quads.push(q.x * w, q.y * h, q.size * q.sx * w, q.size * q.sy * w, q.r, q.g, q.b, q.a * alphaK, q.rot, q.shape, 0, q.style, q.gate);
        }
      });
      const stages = lights.length + (quads.count > 0 ? 1 : 0);
      if (stages === 0) {
        copy.render(input, output, f);
        return;
      }
      let src: Target = input;
      for (let i = 0; i < stages; i++) {
        const last = i === stages - 1;
        let dst: Target;
        if (last) dst = output;
        else if (i % 2 === 0) dst = tmpA = target(tmpA, w, h);
        else dst = tmpB = target(tmpB, w, h);
        const job = lights[i];
        if (job) {
          runLight(src, dst, job, amount, s);
        } else {
          copy.render(src, dst, f);
          dst.bind();
          const from = src;
          quads.draw(w, h, (prog) => {
            prog.tex("u_src", 1, from.tex);
            gl.activeTexture(gl.TEXTURE0);
          });
        }
        src = dst;
      }
    },
    resize(w, h) {
      tmpA?.resize(w, h);
      tmpB?.resize(w, h);
    },
    dispose() {
      tmpA?.dispose();
      tmpB?.dispose();
      quads.dispose();
      light.dispose();
      copy.dispose();
    },
  };
}

registerPost({
  type: "glamfx",
  label: "Glam sparkles",
  kind: "pass",
  params: GLAM_PARAMS,
  create,
});
