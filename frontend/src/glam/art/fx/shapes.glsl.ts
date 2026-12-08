/**
 * Particle shapes as GLSL signed distance functions (SPEC §5.5). `p` is in −1..1 with y DOWN (screen space) and the
 * shape fits inside the unit circle; negative inside. They rely on `sdSegment` and `sdRoundBox` from GLSL_COMMON
 * (viz/gl/glsl.ts), which every glam shader prepends. Distances are first-order estimates: good enough for the
 * one-pixel anti-aliased edge.
 */
import type { ParticleShape } from "../types";

const rot = (a: string) => `mat2 r = mat2(cos(${a}), sin(${a}), -sin(${a}), cos(${a}));`;

export const PARTICLE_SHAPES: readonly ParticleShape[] = [
  { id: "dot", label: "Dot", glsl: "float sdf_dot(vec2 p) { return length(p) - 1.0; }" },
  {
    id: "sparkle4", label: "Sparkle",
    glsl: `float sdf_sparkle4(vec2 p) {
  p = abs(p);
  float a = sqrt(max(p.x, 1e-4)), b = sqrt(max(p.y, 1e-4));
  float f = a + b - 1.0;
  float g = length(vec2(0.5 / a, 0.5 / b));
  return f / g;
}`,
  },
  {
    id: "sparkle8", label: "Big sparkle",
    glsl: `float sdf_sparkle8(vec2 p) {
  ${rot("0.7853982")}
  vec2 q = r * p * 1.45;
  return min(sdf_sparkle4(p), sdf_sparkle4(q) / 1.45);
}`,
  },
  {
    id: "heart", label: "Heart",
    glsl: `float sdf_heart(vec2 p) {
  vec2 q = vec2(abs(p.x) * 0.52, (1.0 - p.y) * 0.48);
  float d;
  if (q.y + q.x > 1.0) {
    vec2 e = q - vec2(0.25, 0.75);
    d = sqrt(dot(e, e)) - 0.35355339;
  } else {
    vec2 a = q - vec2(0.0, 1.0);
    vec2 b = q - 0.5 * max(q.x + q.y, 0.0);
    d = sqrt(min(dot(a, a), dot(b, b))) * sign(q.x - q.y);
  }
  return d * 2.0;
}`,
  },
  {
    id: "star5", label: "Star",
    glsl: `float sdf_star5(vec2 p) {
  const vec2 k1 = vec2(0.809016994, -0.587785252);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.y = -p.y;
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= 1.0;
  vec2 ba = 0.45 * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, 1.0);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y) - 0.06;
}`,
  },
  {
    id: "petal", label: "Petal",
    glsl: `float sdf_petal(vec2 p) {
  p.x /= 0.78 + 0.22 * (0.5 - 0.5 * p.y);
  const float R = 1.336;
  float d1 = length(p - vec2(0.886, 0.0)) - R;
  float d2 = length(p + vec2(0.886, 0.0)) - R;
  return max(d1, d2);
}`,
  },
  {
    id: "snowflake", label: "Snowflake",
    glsl: `float sdf_snowflake(vec2 p) {
  float a = atan(p.y, p.x);
  float sector = 1.0471976;
  a = mod(a + sector * 0.5, sector) - sector * 0.5;
  vec2 q = length(p) * vec2(cos(a), abs(sin(a)));
  float d = sdSegment(q, vec2(0.0), vec2(0.95, 0.0)) - 0.075;
  d = min(d, sdSegment(q, vec2(0.52, 0.0), vec2(0.76, 0.27)) - 0.06);
  d = min(d, sdSegment(q, vec2(0.28, 0.0), vec2(0.45, 0.19)) - 0.055);
  return d;
}`,
  },
  { id: "confetti-rect", label: "Confetti", glsl: "float sdf_confetti_rect(vec2 p) { return sdRoundBox(p, vec2(0.95, 0.5), 0.12); }" },
  {
    id: "confetti-curl", label: "Confetti curl",
    glsl: `float sdf_confetti_curl(vec2 p) {
  float d = abs(p.y - 0.38 * sin(p.x * 3.4)) * 0.8 - 0.11;
  return max(d, abs(p.x) - 0.95);
}`,
  },
  { id: "bubble", label: "Bubble", glsl: "float sdf_bubble(vec2 p) { return length(p) - 1.0; }" },
  { id: "bokeh-disc", label: "Bokeh", glsl: "float sdf_bokeh_disc(vec2 p) { return length(p) - 1.0; }" },
  {
    id: "bokeh-hex", label: "Hex bokeh",
    glsl: `float sdf_bokeh_hex(vec2 p) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * 0.95, k.z * 0.95), 0.95);
  return length(p) * sign(p.y);
}`,
  },
  {
    id: "ember", label: "Ember",
    glsl: `float sdf_ember(vec2 p) {
  return length(vec2(p.x * (1.0 + 0.9 * (0.5 - 0.5 * p.y)), p.y * 0.8 + 0.1)) - 0.9;
}`,
  },
  {
    id: "leaf", label: "Leaf",
    glsl: `float sdf_leaf(vec2 p) {
  ${rot("0.5236")}
  p = r * p;
  p.x /= 0.95;
  p.x += 0.1 * p.y * p.y;
  const float R = 1.336;
  return max(length(p - vec2(0.886, 0.0)) - R, length(p + vec2(0.886, 0.0)) - R) * 0.8;
}`,
  },
  {
    id: "butterfly", label: "Butterfly",
    glsl: `float sdf_butterfly(vec2 p) {
  vec2 q = vec2(abs(p.x), p.y);
  float w1 = (length((q - vec2(0.52, -0.3)) * vec2(1.0, 0.85)) - 0.5) * 0.85;
  float w2 = (length((q - vec2(0.4, 0.42)) * vec2(1.1, 1.0)) - 0.38) * 0.85;
  float body = sdSegment(p, vec2(0.0, -0.5), vec2(0.0, 0.5)) - 0.07;
  return min(min(w1, w2), body);
}`,
  },
  {
    id: "glitter-flake", label: "Glitter flake",
    glsl: `float sdf_glitter_flake(vec2 p) {
  return (max(abs(p.x) * 0.8 + abs(p.y) * 0.45, abs(p.y) * 0.95) - 0.9) * 0.85;
}`,
  },
  {
    id: "note", label: "Music note",
    glsl: `float sdf_note(vec2 p) {
  ${rot("-0.35")}
  vec2 h = r * (p - vec2(-0.3, 0.62));
  float head = length(h * vec2(1.0, 1.45)) - 0.42;
  float stem = sdSegment(p, vec2(0.08, 0.55), vec2(0.08, -0.9)) - 0.075;
  float flag = sdSegment(p, vec2(0.08, -0.9), vec2(0.62, -0.42)) - 0.09;
  return min(head * 0.7, min(stem, flag));
}`,
  },
];

const byId = new Map(PARTICLE_SHAPES.map((s) => [s.id, s]));
export function particleShape(id: string): ParticleShape | undefined {
  return byId.get(id);
}

/** GLSL id → function name. */
export const sdfName = (id: string): string => `sdf_${id.replace(/-/g, "_")}`;

/**
 * Everything a fragment shader needs: every shape's function and `float shapeSdf(int id, vec2 p)` dispatching on
 * the shape's index in PARTICLE_SHAPES.
 */
export function particleGlsl(): string {
  const funcs = PARTICLE_SHAPES.map((s) => s.glsl).join("\n");
  const cases = PARTICLE_SHAPES.map((s, i) => `  if (id == ${i}) return ${sdfName(s.id)}(p);`).join("\n");
  return `${funcs}\nfloat shapeSdf(int id, vec2 p) {\n${cases}\n  return length(p) - 1.0;\n}\n`;
}

/** The index of a shape (the `shape` attribute); falls back to the dot. */
export function shapeIndex(id: string): number {
  const i = PARTICLE_SHAPES.findIndex((s) => s.id === id);
  return i < 0 ? 0 : i;
}
