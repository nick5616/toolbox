/**
 * The six body plans as surfaces in body space (radii, y up, z towards you),
 * with the places the other organs hang from. Each moves with its own gait,
 * locked to the song's beat.
 */
import { clamp, hash, smoothstep } from "../common/rand";
import type { Genome } from "./genome";

export type V3 = [number, number, number];

export interface Motion {
  /** Sound time, seconds. */
  time: number;
  /** Gait cycles (beat / period). */
  cycle: number;
  /** 0..1 how strong the beat is now (the mantle's level and hits). */
  drive: number;
  /** The mantle's loudness `x` (0..1) of its recent past. */
  past(x: number): number;
}

export interface Form {
  sheets: number;
  rows: number;
  cols: number;
  /** The `u` direction joins up with itself. */
  closed: boolean;
  /** How far the camera looks down on it, radians. */
  tilt: number;
  /** How much it turns by itself (a flat animal mustn't go edge on). */
  sway: number;
  /** Screen radius as a share of the stage's height, and where its middle sits. */
  size: number;
  middle: number;
  at(sheet: number, v: number, u: number): V3;
  heart: V3;
  crown: V3;
  /** Where limb `i` of `n` grows from, and the way it points. */
  root(i: number, n: number): { p: V3; d: V3 };
  /** Where along the body the `row`th line of plates runs, `s` 0..1. */
  line(row: number, rows: number, s: number): { sheet: number; v: number; u: number };
}

const TAU = Math.PI * 2;
/** A stroke: quick in, slow out. 0..1 over a cycle. */
export const stroke = (c: number): number => {
  const p = c - Math.floor(c);
  return p < 0.28 ? smoothstep(0, 0.28, p) : 1 - smoothstep(0.28, 1, p);
};

const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function medusa(g: Genome, m: Motion): Form {
  const sym = g.symmetry;
  const W = g.width;
  const H = g.height;
  const pulse = stroke(m.cycle) * (0.06 + 0.12 * m.drive);
  const at = (_: number, v: number, u: number): V3 => {
    const a = u * TAU;
    const e = v * 1.72;
    const wave = m.past(v * 0.35);
    const lobe = 1 + (0.03 + 0.09 * g.ruffle) * Math.abs(Math.cos((a * sym) / 2)) * smoothstep(0.55, 1, v) - 0.03 * g.ruffle;
    const frill = 1 + 0.05 * g.ruffle * Math.sin(a * sym * 3 + m.time * 2) * v * v * v;
    const rad = Math.sin(e) * 1.02 * W * lobe * frill * (1 + wave * 0.14 * v) * (1 - pulse * v * v * 1.6);
    return [Math.cos(a) * rad, (Math.cos(e) * 0.84 * H + 0.04 * Math.cos((a * sym) / 2) * v * v) * (1 + pulse * 0.9) - 0.02, Math.sin(a) * rad];
  };
  return {
    sheets: 1,
    rows: 34,
    cols: 88,
    closed: true,
    tilt: 0.34,
    sway: 1,
    size: 0.24,
    middle: 0.37,
    at,
    heart: [0, 0.2 * H, 0],
    crown: [0, 0.82 * H, 0],
    root: (i, n) => {
      const u = (i + 0.3 * hash(i, 2, g.seed)) / n;
      const p = at(0, 0.99, u);
      return { p, d: norm([p[0] * 0.18, -1, p[2] * 0.18]) };
    },
    line: (row, rows, s) => ({ sheet: 0, v: 0.1 + s * 0.83, u: row / rows }),
  };
}

function lantern(g: Genome, m: Motion): Form {
  const sym = g.symmetry;
  const W = g.width;
  const H = g.height;
  const at = (_: number, v: number, u: number): V3 => {
    const a = u * TAU;
    const e = 0.03 + v * (Math.PI - 0.12);
    const ripple = 1 + Math.sin(v * 9 - m.cycle * TAU) * 0.035 * (0.4 + m.drive) + m.past(v * 0.5) * 0.08;
    const groove = 1 + 0.085 * (0.4 + g.ruffle) * Math.pow(Math.abs(Math.cos((a * sym) / 2)), 0.5) - 0.05;
    const rad = Math.pow(Math.sin(e), 0.72) * 0.7 * W * groove * ripple * (1 - 0.18 * smoothstep(0.6, 1, v));
    return [Math.cos(a) * rad, Math.cos(e) * 1.12 * H * (1 - 0.04 * stroke(m.cycle) * m.drive), Math.sin(a) * rad];
  };
  return {
    sheets: 1,
    rows: 40,
    cols: 72,
    closed: true,
    tilt: 0.2,
    sway: 1.3,
    size: 0.235,
    middle: 0.42,
    at,
    heart: [0, -0.08, 0],
    crown: [0, 1.12 * H, 0],
    root: (i, n) => {
      const side = i % 2 ? 1 : -1;
      const k = Math.floor(i / 2) / Math.max(1, Math.ceil(n / 2));
      const u = (side > 0 ? 0 : 0.5) + (hash(i, 4, g.seed) - 0.5) * 0.16;
      const p = at(0, 0.56 + k * 0.34, u);
      return { p, d: norm([side * (0.75 - k * 0.5), -0.75, (hash(i, 5, g.seed) - 0.5) * 0.3]) };
    },
    line: (row, rows, s) => ({ sheet: 0, v: 0.07 + s * 0.86, u: (row + 0.0) / rows }),
  };
}

function chain(g: Genome, m: Motion): Form {
  const n = g.segments;
  const W = g.width;
  const H = g.height;
  const sym = g.symmetry;
  const centre = (j: number): V3 => {
    const k = n > 1 ? j / (n - 1) : 0;
    const bend = Math.sin(k * 3.6 + hash(1, 8, g.seed) * 6 + m.time * 0.55) * (0.2 + 0.18 * k);
    return [bend, (1.12 - k * 2.25) * H, Math.cos(k * 2.8 + m.time * 0.4) * 0.14];
  };
  const radius = (j: number) => {
    const k = n > 1 ? j / (n - 1) : 0;
    return (0.66 - 0.34 * k + 0.07 * (hash(j, 9, g.seed) - 0.5)) * W * (j === 0 ? 1.12 : 1);
  };
  const at = (j: number, v: number, u: number): V3 => {
    const a = u * TAU;
    const c = centre(j);
    const pulse = stroke(m.cycle - j / n) * (0.1 + 0.16 * m.drive);
    const e = v * 1.8;
    const r = radius(j) * (1 + (0.04 + 0.1 * g.ruffle) * Math.abs(Math.cos((a * sym) / 2)) * v * v) * (1 - pulse * v * v * 1.4) * (1 + m.past((j / n) * 0.6) * 0.12 * v);
    const x = Math.sin(e) * r;
    return [c[0] + Math.cos(a) * x, c[1] + Math.cos(e) * radius(j) * 0.74 * (1 + pulse), c[2] + Math.sin(a) * x];
  };
  return {
    sheets: n,
    rows: 12,
    cols: 40,
    closed: true,
    tilt: 0.3,
    sway: 0.8,
    size: 0.19,
    middle: 0.43,
    at,
    heart: centre(0),
    crown: [centre(0)[0], centre(0)[1] + radius(0) * 0.74, 0],
    root: (i) => {
      const j = i % n;
      const u = hash(i, 4, g.seed);
      const p = at(j, 0.97, u);
      const c = centre(j);
      return { p, d: norm([(p[0] - c[0]) * 1.4, -0.45, (p[2] - c[2]) * 1.4]) };
    },
    line: (row, rows, s) => {
      const j = Math.min(n - 1, Math.floor(s * n));
      return { sheet: j, v: 0.25 + (s * n - j) * 0.65, u: (row + 0.5 * (j % 2)) / rows };
    },
  };
}

function wing(g: Genome, m: Motion): Form {
  const W = g.width;
  const H = g.height;
  const sym = g.symmetry;
  const flap = 0.24 + 0.36 * m.drive;
  const phase = m.cycle * TAU;
  const at = (sheet: number, v: number, u: number): V3 => {
    const x = (u - 0.5) * 2;
    const k = Math.abs(x);
    const lead = 0.74 * Math.cos(k * 1.5) - 0.12 * k + 0.02;
    const trail = -0.6 + 0.42 * Math.pow(k, 0.8) + 0.1 * (0.3 + g.ruffle) * Math.sin(k * sym * 3.2) * k * (1 - k);
    const y = (lead + (Math.min(lead, trail) - lead) * v) * H * 1.08;
    const beat = Math.sin(phase - k * 2.4) * flap * Math.pow(k, 1.5);
    const thick = Math.max(0, 1 - k * k * 1.6) * Math.pow(Math.sin(Math.PI * clamp(0.04 + v * 0.92)), 0.6);
    const horn = Math.exp(-(((k - 0.17) / 0.05) ** 2)) * Math.max(0, 1 - v * 6) * 0.3;
    const curl = Math.pow(k, 4) * (0.22 + 0.1 * Math.sin(phase));
    return [x * 1.7 * W * (1 - curl * 0.12), y + beat * 0.36 + horn + curl * 0.5, beat * 0.95 + thick * (sheet === 0 ? 0.55 : -0.2) + m.past(k * 0.5) * 0.08 * thick];
  };
  return {
    sheets: 2,
    rows: 22,
    cols: 68,
    closed: false,
    tilt: -0.12,
    sway: 0.35,
    size: 0.245,
    middle: 0.4,
    at,
    heart: [0, 0.12, 0.3],
    crown: [0, 0.74 * H, 0.15],
    root: (i, n) => {
      if (i % 7 === 0) return { p: [(hash(i, 3, g.seed) - 0.5) * 0.1, -0.52 * H, 0], d: norm([(hash(i, 6, g.seed) - 0.5) * 0.3, -1, 0]) };
      const u = 0.06 + 0.88 * ((i + 0.5) / n);
      const p = at(0, 1, u);
      return { p, d: norm([(u - 0.5) * 0.7, -1, -0.1]) };
    },
    line: (row, rows, s) => {
      // fanned from the head, out over the wings
      const u = (row + 0.5) / rows - 0.5;
      return { sheet: 0, v: 0.1 + s * (0.8 - Math.abs(u) * 0.5), u: 0.5 + u * (0.3 + s * 1.3) };
    },
  };
}

function star(g: Genome, m: Motion): Form {
  const sym = g.symmetry;
  const W = g.width;
  const spin = m.time * 0.05;
  const arms: V3[] = Array.from({ length: sym }, (_, i) => {
    const a = (i / sym) * TAU + spin + (hash(i, 2, g.seed) - 0.5) * 0.35 + Math.PI / 2;
    return norm([Math.cos(a), Math.sin(a), (i % 2 ? 0.45 : -0.2) + (hash(i, 3, g.seed) - 0.5) * 0.3]);
  });
  const reach = (i: number) => (0.72 + 0.45 * hash(i, 4, g.seed)) * (1 + 0.16 * stroke(m.cycle - (i % 3) / 3) * m.drive + 0.14 * m.past((i % 4) / 6));
  const lens = arms.map((_, i) => reach(i));
  const at = (_: number, v: number, u: number): V3 => {
    const e = v * Math.PI;
    const a = u * TAU;
    const d: V3 = [Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a)];
    let r = 0.4 * (1 + 0.07 * g.ruffle * Math.sin(a * sym + e * 6));
    let out = 0;
    for (let i = 0; i < arms.length; i++) {
      const c = arms[i]!;
      const dot = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
      if (dot > 0.7) out = Math.max(out, Math.pow(dot, 30) * lens[i]!);
    }
    r += out;
    return [d[0] * r * W, d[1] * r, d[2] * r];
  };
  return {
    sheets: 1,
    rows: 46,
    cols: 84,
    closed: true,
    tilt: 0.16,
    sway: 0.6,
    size: 0.215,
    middle: 0.45,
    at,
    heart: [0, 0, 0],
    crown: [0, 0.6, 0],
    root: (i) => {
      const k = i % sym;
      const c = arms[k]!;
      const r = (0.4 + lens[k]!) * 0.93;
      return { p: [c[0] * r * W, c[1] * r, c[2] * r], d: norm([c[0] + (hash(i, 7, g.seed) - 0.5) * 0.9, c[1] + (hash(i, 8, g.seed) - 0.5) * 0.9, c[2]]) };
    },
    line: (row, rows, s) => {
      // out along an arm: found from its direction
      const c = arms[row % sym]!;
      const ring = Math.floor(row / sym);
      const e = Math.acos(clamp(c[1], -1, 1)) + (ring ? 0.22 : 0);
      let a = Math.atan2(c[2], c[0]) / TAU;
      if (a < 0) a += 1;
      void rows;
      const off = (1 - s) * 0.34;
      return { sheet: 0, v: clamp((e + (row % 2 ? off : -off)) / Math.PI, 0.02, 0.98), u: a };
    },
  };
}

function coil(g: Genome, m: Motion): Form {
  const W = g.width;
  const turns = 2.1 + hash(2, 5, g.seed) * 0.35;
  const chambers = g.segments * 3;
  const rock = Math.sin(m.cycle * TAU) * (0.03 + 0.07 * m.drive);
  const frame = (v: number) => {
    const th = -v * turns * TAU + turns * TAU - 1.15 + rock;
    const rho = 0.13 * Math.exp(v * 2.02) * W;
    return { th, rho, cx: Math.cos(th) * rho - 0.12, cy: Math.sin(th) * rho + 0.12 };
  };
  const at = (_: number, v: number, u: number): V3 => {
    const f = frame(v);
    const a = u * TAU;
    const seam = Math.pow(Math.abs(Math.cos(v * chambers * Math.PI)), 0.25);
    const lip = 1 + smoothstep(0.93, 1, v) * (0.12 + 0.18 * g.ruffle + 0.14 * m.past(0));
    const tr = f.rho * 0.47 * (0.9 + 0.1 * seam) * lip * (1 + m.past((1 - v) * 0.5) * 0.08);
    return [f.cx + Math.cos(f.th) * Math.cos(a) * tr, f.cy + Math.sin(f.th) * Math.cos(a) * tr, Math.sin(a) * tr * 1.1];
  };
  const mouth = frame(1);
  const before = frame(0.97);
  const out = norm([mouth.cx - before.cx, mouth.cy - before.cy, 0.1]);
  const inner = frame(0.78);
  return {
    sheets: 1,
    rows: 110,
    cols: 30,
    closed: true,
    tilt: 0.1,
    sway: 0.45,
    size: 0.25,
    middle: 0.45,
    at,
    heart: [inner.cx, inner.cy, 0],
    crown: [frame(0.55).cx, frame(0.55).cy + 0.3, 0],
    root: (i, n) => {
      const u = (i + 0.5) / n;
      const p = at(0, 0.995, u);
      return { p, d: norm([out[0] + (p[0] - mouth.cx) * 0.9, out[1] + (p[1] - mouth.cy) * 0.9 - 0.25, p[2] * 0.9]) };
    },
    line: (row, rows, s) => {
      // the outer wall and both faces
      const u = ((row + 0.5) / rows - 0.5) * 0.8 + 1;
      return { sheet: 0, v: 0.2 + s * 0.78, u: u % 1 };
    },
  };
}

export const FORMS: Record<Genome["plan"], (g: Genome, m: Motion) => Form> = { medusa, lantern, chain, wing, star, coil };
