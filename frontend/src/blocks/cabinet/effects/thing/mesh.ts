/**
 * The creature's anatomy, built once from the seed (head, maw, teeth, eyes,
 * suckers) or rebuilt every frame (the six arms, which move). Every vertex
 * carries position, normal, a rest position (so the skin's markings stay on
 * the skin) and four numbers: how much the mouth moves it, how raw it is, how
 * much light reaches it, and what it is.
 */

export const STRIDE = 13;
export type V3 = [number, number, number];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function seededRandom(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise in three dimensions, 0..1. */
export function valueNoise(seed: number): (x: number, y: number, z: number) => number {
  const r = seededRandom(seed);
  const table = Float32Array.from({ length: 512 }, () => r());
  const h = (x: number, y: number, z: number) => table[(x * 157 + y * 113 + z * 271 + ((x * y) & 63) * 7) & 511]!;
  return (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    let fx = x - ix;
    let fy = y - iy;
    let fz = z - iz;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    fz = fz * fz * (3 - 2 * fz);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(h(ix, iy, iz), h(ix + 1, iy, iz), fx), l(h(ix, iy + 1, iz), h(ix + 1, iy + 1, iz), fx), fy),
      l(l(h(ix, iy, iz + 1), h(ix + 1, iy, iz + 1), fx), l(h(ix, iy + 1, iz + 1), h(ix + 1, iy + 1, iz + 1), fx), fy),
      fz,
    );
  };
}

export interface Geometry {
  data: Float32Array;
  index: Uint32Array;
}

/** Indices for a (cols+1) × (rows+1) grid, facing the side of ∂col × ∂row. */
export function gridIndex(cols: number, rows: number): Uint32Array {
  const out = new Uint32Array(cols * rows * 6);
  let n = 0;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      out[n++] = a;
      out[n++] = b;
      out[n++] = c;
      out[n++] = b;
      out[n++] = d;
      out[n++] = c;
    }
  return out;
}

/** Normals of a grid from its neighbours, written into data[o+3..o+5]. */
function gridNormals(data: Float32Array, cols: number, rows: number, wrap: boolean, flip: number): void {
  const at = (i: number, j: number) => {
    const k = (j * (cols + 1) + i) * STRIDE;
    return [data[k]!, data[k + 1]!, data[k + 2]!] as V3;
  };
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const l = wrap && i === 0 ? cols - 1 : Math.max(0, i - 1);
      const r = wrap && i === cols ? 1 : Math.min(cols, i + 1);
      const du = sub(at(r, j), at(l, j));
      const dv = sub(at(i, Math.min(rows, j + 1)), at(i, Math.max(0, j - 1)));
      let n = unit(cross(du, dv));
      if (Math.hypot(du[0], du[1], du[2]) < 1e-7) {
        const j2 = j === 0 ? 1 : rows - 1;
        n = unit(cross(sub(at(r, j2), at(l, j2)), dv));
      }
      const k = (j * (cols + 1) + i) * STRIDE;
      data[k + 3] = n[0] * flip;
      data[k + 4] = n[1] * flip;
      data[k + 5] = n[2] * flip;
    }
}

// ---------------------------------------------------------------- the head

export const MAW: V3 = [0.02, -0.04, 0.0];
/** Where the lips are, closed. */
export const LIP_R = 0.2;
export const LIP_Z = 0.4;

/** Eyes: where (x, y), how big, and how crooked. */
export const EYES: readonly [x: number, y: number, r: number, tilt: number][] = [
  [-0.41, 0.25, 0.142, 0.35],
  [0.4, 0.31, 0.098, -0.5],
  [0.04, 0.5, 0.058, 0.1],
  [-0.53, -0.13, 0.064, 1.1],
  [0.43, -0.27, 0.116, 0.55],
  [-0.23, -0.47, 0.07, -0.35],
  [0.6, 0.06, 0.045, 0.9],
];

export interface Eye {
  /** Centre of the ball. */
  c: V3;
  r: number;
  /** The way its socket faces, and the socket's across and up. */
  f: V3;
  u: V3;
  s: V3;
}

/** The lip's wandering outline, so no part of the mouth is a circle. */
export function lipRadius(a: number): number {
  return LIP_R * (1 + 0.1 * Math.sin(2 * a + 1.9) + 0.07 * Math.sin(3 * a - 0.4) + 0.035 * Math.sin(7 * a + 2) + 0.02 * Math.sin(17 * a));
}

/** The surface before lumps: v 0 = under the water at the edge, 0.62 = the lip, 1 = the bottom of the throat. */
export function profile(a: number, v: number): V3 {
  const lip = lipRadius(a);
  const reach = 0.76 * (1 + 0.13 * Math.sin(3 * a + 0.7) + 0.08 * Math.sin(5 * a - 1.3));
  let r: number;
  let z: number;
  if (v <= 0.55) {
    const q = v / 0.55;
    r = reach + (lip + 0.075 - reach) * q;
    z = -0.2 + (LIP_Z - 0.035 + 0.2) * Math.sin((q * Math.PI) / 2) ** 0.9;
  } else if (v <= 0.68) {
    // the lip rolls over
    const t = (v - 0.55) / 0.13;
    const th = t * Math.PI;
    r = lip + 0.03 + Math.cos(th) * 0.045;
    z = LIP_Z - 0.035 + Math.sin(th) * 0.075;
  } else {
    const t = (v - 0.68) / 0.32;
    r = 0.012 + (lip - 0.017) * (1 - t) ** 1.15;
    z = LIP_Z - 0.035 - 0.72 * t ** 0.85;
  }
  return [MAW[0] + Math.cos(a) * r, MAW[1] + Math.sin(a) * r, z];
}

/** How much opening the mouth moves a point at v (the shader and the teeth use this too). */
export const mouthWeight = (v: number): number => (v < 0.55 ? smooth(0.32, 0.55, v) : v < 0.68 ? 1 : 1 - 0.75 * smooth(0.68, 1, v));

export function opened(p: V3, w: number, open: number): V3 {
  const k = 1 + open * 0.46 * w;
  return [MAW[0] + (p[0] - MAW[0]) * k, MAW[1] + (p[1] - MAW[1]) * k, p[2] + open * 0.05 * w];
}

/** The height of the head over (x, y), outside the lips. */
function headAt(x: number, y: number): { p: V3; n: V3 } {
  const a = Math.atan2(y - MAW[1], x - MAW[0]);
  const want = Math.hypot(x - MAW[0], y - MAW[1]);
  let lo = 0;
  let hi = 0.55;
  for (let i = 0; i < 24; i++) {
    const v = (lo + hi) / 2;
    const p = profile(a, v);
    if (Math.hypot(p[0] - MAW[0], p[1] - MAW[1]) > want) lo = v;
    else hi = v;
  }
  const p = profile(a, lo);
  const n = unit(cross(sub(profile(a + 0.02, lo), profile(a - 0.02, lo)), sub(profile(a, Math.min(0.55, lo + 0.02)), profile(a, Math.max(0, lo - 0.02)))));
  return { p, n: n[2] < 0 ? scale(n, -1) : n };
}

export function placeEyes(): Eye[] {
  return EYES.map(([x, y, r, tilt]) => {
    const { p, n } = headAt(x, y);
    const f = unit(add(scale(n, 0.75), [0, 0, 0.55]));
    let s = unit(cross([0, 1, 0], f));
    let u = cross(f, s);
    const c0 = Math.cos(tilt);
    const s0 = Math.sin(tilt);
    [s, u] = [add(scale(s, c0), scale(u, s0)), add(scale(u, c0), scale(s, -s0))];
    return { c: add(p, scale(n, r * 0.06)), r, f, u, s };
  });
}

export function headGeometry(seed: number, eyes: readonly Eye[]): Geometry {
  const cols = 420;
  const rows = 230;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  const noise = valueNoise(seed + 3);
  // base surface, then its normals, then the lumps pushed along them
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const a = (i / cols) * Math.PI * 2;
      const p = profile(a, v);
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set(p, k);
    }
  }
  gridNormals(data, cols, rows, true, 1);
  for (let j = 0; j <= rows; j++) {
    const v = j / rows;
    for (let i = 0; i <= cols; i++) {
      const k = (j * (cols + 1) + i) * STRIDE;
      const a = (i / cols) * Math.PI * 2;
      const p: V3 = [data[k]!, data[k + 1]!, data[k + 2]!];
      const n: V3 = [data[k + 3]!, data[k + 4]!, data[k + 5]!];
      const outer = 1 - smooth(0.42, 0.56, v);
      // swellings, folds of slack skin and a rash of nodules
      let d = (noise(p[0] * 5, p[1] * 5, p[2] * 5) - 0.5) * 0.085 * outer;
      d += (noise(p[0] * 11 + 7, p[1] * 11, p[2] * 11) - 0.5) * 0.04 * (0.4 + outer * 0.6);
      const nod = noise(p[0] * 26, p[1] * 26 + 3, p[2] * 26);
      d += smooth(0.68, 0.9, nod) * 0.022 * outer;
      const ridge = 1 - Math.abs(noise(p[0] * 7 + 2, p[1] * 7 + 9, p[2] * 7) * 2 - 1);
      d += ridge ** 4 * 0.018 * outer;
      // creases run out from the mouth
      const creaseBand = smooth(0.22, 0.5, v) * (1 - smooth(0.62, 0.75, v));
      const warp = noise(p[0] * 9, p[1] * 9, 4) * 5;
      d -= Math.abs(Math.sin(a * 13 + warp)) ** 0.35 * -0.02 * creaseBand;
      // the gullet is ridged
      const inner = smooth(0.66, 0.74, v);
      d += Math.sin(v * 150 + Math.sin(a * 5) * 3 + noise(p[0] * 20, p[1] * 20, 2) * 6) * 0.0032 * inner + Math.sin(a * 19 + Math.sin(v * 20) * 2 + noise(a * 3, v * 9, 1) * 5) * 0.005 * inner * (1 - smooth(0.9, 1, v));
      // the lips are torn and uneven
      const lips = smooth(0.5, 0.58, v) * (1 - smooth(0.66, 0.74, v));
      d += (noise(Math.cos(a) * 8, Math.sin(a) * 8, v * 22) - 0.5) * 0.05 * lips - smooth(0.62, 0.9, noise(Math.cos(a) * 14, Math.sin(a) * 14, 5)) * 0.022 * lips;
      let socket = 0;
      let rim = 0;
      for (const e of eyes) {
        const q = sub(p, e.c);
        const dist = Math.hypot(q[0], q[1], q[2]) / e.r;
        if (dist > 2.6) continue;
        const up = dot(q, e.u) / e.r;
        const brow = Math.exp(-(((dist - 1.38) / 0.3) ** 2)) * (1 + 0.55 * smooth(-0.2, 1, up));
        d += e.r * (0.42 * brow - 0.7 * (1 - smooth(0.85, 1.2, dist)) + 0.07 * Math.sin(dist * 15) * smooth(1.4, 2.2, dist) * (1 - smooth(2.2, 2.6, dist)));
        socket = Math.max(socket, 1 - smooth(1.0, 1.9, dist));
        rim = Math.max(rim, brow);
      }
      const q = add(p, scale(n, d));
      data.set(q, k);
      data.set(q, k + 6);
      // raw and red round the mouth and eyes; dark in the gullet, creases and at the water
      const raw = Math.max(smooth(0.5, 0.68, v) * (0.75 + 0.25 * noise(p[0] * 13, p[1] * 13, 1)), socket * 0.45);
      let ao = 1 - 0.5 * socket - 0.55 * smooth(0.72, 1, v);
      ao *= 0.35 + 0.65 * smooth(-0.14, 0.12, q[2]);
      ao *= clamp(1 + d * 5 * outer - creaseBand * 0.12, 0.45, 1.05);
      data[k + 9] = mouthWeight(v);
      data[k + 10] = raw;
      data[k + 11] = clamp(ao, 0.05, 1);
      data[k + 12] = smooth(0.6, 0.72, v) + rim * 0.001;
    }
  }
  gridNormals(data, cols, rows, true, 1);
  // the normals of the gullet must face into it
  return { data, index: gridIndex(cols, rows) };
}

// ---------------------------------------------------------------- teeth

export interface Tooth {
  a: number;
  v: number;
  len: number;
  wide: number;
  /** Toward the middle (0) or straight up out of the lip (1). */
  rise: number;
  twist: number;
}

export function teethOf(seed: number): Tooth[] {
  const r = seededRandom(seed * 13 + 1);
  const out: Tooth[] = [];
  const rows: [v: number, count: number, len: number, rise: number][] = [
    [0.655, 41, 0.108, 0.62],
    [0.705, 33, 0.085, 0.42],
    [0.765, 27, 0.062, 0.32],
    [0.835, 21, 0.042, 0.25],
  ];
  for (const [v, count, len, rise] of rows) {
    for (let i = 0; i < count; i++) {
      if (r() < 0.07) continue; // gaps
      const h = r();
      const long = r() < 0.13 ? 1.55 : 1;
      out.push({
        a: ((i + (r() - 0.5) * 0.7) / count) * Math.PI * 2 + v * 9,
        v: v + (r() - 0.5) * 0.018,
        len: len * (0.5 + 0.75 * h) * long * (r() < 0.08 ? 0.4 : 1),
        wide: len * (0.11 + 0.05 * r()),
        rise: rise + (r() - 0.5) * 0.3,
        twist: (r() - 0.5) * 0.9,
      });
    }
  }
  return out;
}

/** A needle: along +z, unit length and base radius, hooking toward +x. */
export function needleGeometry(): Geometry {
  const cols = 8;
  const rows = 9;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  for (let j = 0; j <= rows; j++) {
    const h = j / rows;
    const rad = (1 - h) ** 0.75 * (h < 0.12 ? 1.15 : 1) + 0.02;
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set([Math.cos(th) * rad, Math.sin(th) * rad * 0.8, h], k);
      data.set([Math.cos(th) * rad, Math.sin(th) * rad, h], k + 6);
      data.set([0, 0, 1, h], k + 9);
    }
  }
  gridNormals(data, cols, rows, true, 1);
  return { data, index: gridIndex(cols, rows) };
}

// ---------------------------------------------------------------- suckers

/** A cup facing +z, radius 1: a fleshy ring round a dark pit. */
export function suckerGeometry(): Geometry {
  const cols = 14;
  const prof: [r: number, z: number, ao: number, raw: number][] = [
    [1.18, -0.3, 0.6, 0.1],
    [1.04, 0.14, 0.9, 0.2],
    [0.86, 0.42, 1, 0.45],
    [0.64, 0.45, 1, 0.75],
    [0.46, 0.24, 0.6, 0.9],
    [0.3, -0.06, 0.25, 1],
    [0.12, -0.18, 0.1, 1],
    [0.0, -0.2, 0.08, 1],
  ];
  const rows = prof.length - 1;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  for (let j = 0; j <= rows; j++) {
    const [r, z, ao, raw] = prof[j]!;
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set([Math.cos(th) * r, Math.sin(th) * r, z], k);
      data.set([Math.cos(th) * r * 0.05, Math.sin(th) * r * 0.05, z * 0.05], k + 6);
      data.set([0, raw, ao, 0], k + 9);
    }
  }
  gridNormals(data, cols, rows, true, 1);
  return { data, index: gridIndex(cols, rows) };
}

// ---------------------------------------------------------------- eyes and lids

/** A ball of radius 1 whose pole is +z (the way it looks). */
export function ballGeometry(): Geometry {
  const cols = 48;
  const rows = 36;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  for (let j = 0; j <= rows; j++) {
    const ph = Math.PI * (j / rows);
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const p: V3 = [Math.sin(ph) * Math.cos(th), -Math.sin(ph) * Math.sin(th), -Math.cos(ph)];
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set(p, k);
      data.set(p, k + 3);
      data.set(p, k + 6);
      data.set([0, 0, 1, 0], k + 9);
    }
  }
  return { data, index: gridIndex(cols, rows) };
}

/** A lid: a cap round +y reaching `half` radians, with a thick wet edge. */
export function lidGeometry(half: number): Geometry {
  const cols = 44;
  const rows = 14;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const ph = half * t;
    const edge = smooth(0.82, 0.95, t);
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const rad = 1.14 + 0.085 * edge - (t === 1 ? 0.12 : 0) + 0.014 * Math.sin(th * 9 + t * 21);
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set([Math.sin(ph) * Math.cos(th) * rad, Math.cos(ph) * rad, Math.sin(ph) * Math.sin(th) * rad], k);
      data.set([Math.cos(th) * t * 0.09, t * 0.13, Math.sin(th) * t * 0.09], k + 6);
      data.set([0, 0.05 + 0.4 * edge, 0.85 - 0.25 * edge, 0], k + 9);
    }
  }
  gridNormals(data, cols, rows, true, -1);
  return { data, index: gridIndex(cols, rows) };
}

// ---------------------------------------------------------------- the well

export const WELL_R = 1.3;

export function wallGeometry(): Geometry {
  const cols = 160;
  const rows = 8;
  const data = new Float32Array((cols + 1) * (rows + 1) * STRIDE);
  for (let j = 0; j <= rows; j++) {
    const z = -0.25 + (j / rows) * 5;
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set([Math.cos(th) * WELL_R, Math.sin(th) * WELL_R, z, -Math.cos(th), -Math.sin(th), 0, th, z, 0, 0, 0, 1, 0], k);
    }
  }
  return { data, index: gridIndex(cols, rows) };
}

export function waterGeometry(): Geometry {
  const cols = 96;
  const data = new Float32Array((cols + 1) * 2 * STRIDE);
  for (let j = 0; j <= 1; j++)
    for (let i = 0; i <= cols; i++) {
      const th = (i / cols) * Math.PI * 2;
      const r = j ? 0 : WELL_R;
      const k = (j * (cols + 1) + i) * STRIDE;
      data.set([Math.cos(th) * r, Math.sin(th) * r, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0], k);
    }
  return { data, index: gridIndex(cols, 1) };
}

// ---------------------------------------------------------------- the arms

export const ARM_ROWS = 110;
export const ARM_COLS = 26;
export const SUCKERS_PER_ARM = 54;

export interface ArmPose {
  /** Which way it leaves the body. */
  angle: number;
  /** How far up the wall it is pulled, 0..1 (smoothed). */
  pull: number;
  /** How hard its throat is working, 0..1 (with inertia). */
  voice: number;
  /** Its own travelling wave. */
  phase: number;
  /** Highest it can reach and stay in the picture. */
  top: number;
}

/** Where the middle of an arm runs, s 0..1 from the body to the tip. */
export function armPath(arm: number, pose: ArmPose): V3[] {
  const a = pose.angle;
  const hand = arm % 2 ? 1 : -1;
  const at = (ang: number, r: number, z: number): V3 => [Math.cos(ang) * r, Math.sin(ang) * r, z];
  const h = 0.06 + pose.pull * pose.top;
  const wall = WELL_R - 0.07;
  const low = 1 - smooth(0, 0.35, pose.pull);
  // body, over the water, to the wall, up it, and the curl at the end
  const pts: V3[] = [
    at(a - hand * 0.06, 0.2, 0.0),
    at(a, 0.56, 0.19),
    at(a + hand * 0.1, 0.89, 0.1 + 0.12 * (1 - low)),
    at(a + hand * (0.19 + 0.2 * low), wall - 0.11 * low, 0.04 + h * 0.34),
    at(a + hand * (0.33 + 0.33 * low), wall - 0.015 - 0.16 * low, 0.03 + h * 0.74),
    at(a + hand * (0.49 + 0.36 * low), wall - 0.05 - 0.29 * low, 0.04 + h),
  ];
  const end = pts[5]!;
  // the tip peels off the wall and curls back on itself
  const inward = unit([-end[0], -end[1], 0]);
  const round = unit(cross([0, 0, 1], end));
  const along = scale(round, hand);
  const curl = (k: number, i: number, up: number): V3 => add(add(add(end, scale(along, k)), scale(inward, i)), [0, 0, up]);
  pts.push(curl(0.14, 0.09, 0.02), curl(0.13, 0.21, -0.02), curl(0.03, 0.2, -0.03), curl(0.055, 0.135, -0.025));
  return pts;
}

/** Catmull-Rom through the points, t 0..1 by segment. */
export function spline(pts: readonly V3[], t: number): V3 {
  const n = pts.length - 1;
  const x = clamp(t, 0, 0.9999) * n;
  const i = Math.floor(x);
  const f = x - i;
  const p0 = pts[Math.max(0, i - 1)]!;
  const p1 = pts[i]!;
  const p2 = pts[i + 1]!;
  const p3 = pts[Math.min(n, i + 2)]!;
  const out: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) out[k] = 0.5 * (2 * p1[k]! + (p2[k]! - p0[k]!) * f + (2 * p0[k]! - 5 * p1[k]! + 4 * p2[k]! - p3[k]!) * f * f + (3 * p1[k]! - p0[k]! - 3 * p2[k]! + p3[k]!) * f * f * f);
  return out;
}

export const armRadius = (s: number): number => 0.014 + 0.165 * (1 - s) ** 1.25 + 0.012 * Math.sin(s * Math.PI);

/**
 * Writes one arm's tube into `data` at `off` (in floats) and its suckers'
 * matrices and tints into `cups` from instance `first`.
 */
export function buildArm(arm: number, pose: ArmPose, data: Float32Array, off: number, cups: Float32Array, first: number, noise: (x: number, y: number, z: number) => number): void {
  const pts = armPath(arm, pose);
  const hand = arm % 2 ? 1 : -1;
  const line: V3[] = [];
  const amp = 0.035 + pose.voice * 0.075;
  for (let j = 0; j <= ARM_ROWS; j++) {
    const s = j / ARM_ROWS;
    const p = spline(pts, s);
    const out = unit([p[0], p[1], 0]);
    const side = unit(cross([0, 0, 1], out));
    const env = smooth(0.06, 0.45, s);
    const w = Math.sin(s * 11.5 - pose.phase + arm * 2.1) * amp * env;
    const w2 = Math.sin(s * 19 - pose.phase * 1.7 + arm) * amp * 0.35 * smooth(0.4, 0.9, s);
    let q = add(p, add(scale(side, w), [0, 0, w2]));
    q = add(q, scale(out, -Math.abs(w) * 0.3));
    // it presses against the stone, it doesn't pass through it
    const r = Math.hypot(q[0], q[1]);
    const most = WELL_R - armRadius(s) * 0.82;
    if (r > most) q = [(q[0] / r) * most, (q[1] / r) * most, q[2]];
    line.push(q);
  }
  let length = 0;
  const run: number[] = [0];
  for (let j = 1; j <= ARM_ROWS; j++) {
    const d = sub(line[j]!, line[j - 1]!);
    length += Math.hypot(d[0], d[1], d[2]);
    run.push(length);
  }
  // a frame carried along the arm: n starts facing up and out, so the underside is known
  let n: V3 = unit([Math.cos(pose.angle) * 0.3, Math.sin(pose.angle) * 0.3, 1]);
  const frames: { t: V3; n: V3; b: V3 }[] = [];
  for (let j = 0; j <= ARM_ROWS; j++) {
    const t = unit(sub(line[Math.min(ARM_ROWS, j + 1)]!, line[Math.max(0, j - 1)]!));
    n = unit(sub(n, scale(t, dot(n, t))));
    frames.push({ t, n, b: cross(t, n) });
  }
  const radiusAt = (j: number): number => {
    const s = j / ARM_ROWS;
    const bulge = 1 + 0.05 * Math.sin(run[j]! * 46) * smooth(0.1, 0.4, s) + (noise(run[j]! * 9, arm * 7, 0) - 0.5) * 0.22 * (1 - s * 0.6);
    const pulse = 1 + pose.voice * 0.14 * Math.max(0, Math.sin(run[j]! * 9 - pose.phase * 2.3)) ** 3;
    return armRadius(s) * bulge * pulse * (j === ARM_ROWS ? 0.15 : 1);
  };
  // the underside turns toward us as it climbs
  const under = (s: number) => hand * (0.55 + 1.35 * smooth(0.15, 0.95, s));
  for (let j = 0; j <= ARM_ROWS; j++) {
    const s = j / ARM_ROWS;
    const c = line[j]!;
    const { n: fn, b } = frames[j]!;
    const r = radiusAt(j);
    const belly = Math.PI + under(s) * -1;
    for (let i = 0; i <= ARM_COLS; i++) {
      const th = (i / ARM_COLS) * Math.PI * 2;
      const d = add(scale(fn, Math.cos(th)), scale(b, Math.sin(th)));
      // the belly is flat and pale, the back ridged
      const low = Math.max(0, Math.cos(th - belly));
      const back = Math.max(0, -Math.cos(th - belly));
      const lump = (noise(run[j]! * 24 + arm * 11, Math.cos(th) * 3, Math.sin(th) * 3) - 0.5) * 0.3 + (back > 0.6 ? (noise(run[j]! * 40, th * 6, arm) - 0.5) * 0.25 : 0);
      const rr = r * (1 - 0.16 * low ** 3 + lump * (1 - s * 0.5));
      const k = off + (j * (ARM_COLS + 1) + i) * STRIDE;
      data[k] = c[0] + d[0] * rr;
      data[k + 1] = c[1] + d[1] * rr;
      data[k + 2] = c[2] + d[2] * rr;
      data[k + 3] = d[0];
      data[k + 4] = d[1];
      data[k + 5] = d[2];
      data[k + 6] = Math.cos(th) * 0.1 + arm * 1.7;
      data[k + 7] = Math.sin(th) * 0.1;
      data[k + 8] = run[j]!;
      data[k + 9] = 0;
      data[k + 10] = smooth(0.45, 0.95, low);
      const contact = smooth(WELL_R - 0.12, WELL_R, Math.hypot(data[k]!, data[k + 1]!));
      data[k + 11] = (0.4 + 0.6 * smooth(-0.1, 0.13, data[k + 2]!)) * (1 - contact * 0.55) * (0.62 + 0.38 * smooth(0, 0.18, s));
      data[k + 12] = 0;
    }
  }
  // suckers: two rows along the belly, smaller toward the tip
  for (let i = 0; i < SUCKERS_PER_ARM; i++) {
    const row = i % 2;
    const along = Math.floor(i / 2) / (SUCKERS_PER_ARM / 2);
    const s = 0.1 + 0.86 * (1 - (1 - along) ** 1.35) + row * 0.012;
    const x = s * ARM_ROWS;
    const j = Math.min(ARM_ROWS - 1, Math.floor(x));
    const f = x - j;
    const c = add(line[j]!, scale(sub(line[j + 1]!, line[j]!), f));
    const { t, n: fn, b } = frames[j]!;
    const r = radiusAt(j);
    const th = Math.PI - under(s) + (row ? 0.46 : -0.46);
    const d = unit(add(scale(fn, Math.cos(th)), scale(b, Math.sin(th))));
    const jitter = 0.8 + 0.4 * noise(i * 3.1, arm * 5.3, 1);
    const size = r * 0.34 * jitter;
    const p = add(c, scale(d, r * 0.86));
    const sx = unit(cross(t, d));
    const sy = cross(d, sx);
    const k = (first + i) * 16;
    cups.set([sx[0] * size, sx[1] * size, sx[2] * size, 0, sy[0] * size, sy[1] * size, sy[2] * size, 0, d[0] * size, d[1] * size, d[2] * size, 0, p[0], p[1], p[2], 1], k);
  }
}

/** A tileable block of noise with its slope: r = value, gba = gradient (biased to 0.5). */
export function noiseBlock(seed: number, size: number, cells: number, cellular: boolean): Uint8Array {
  const r = seededRandom(seed);
  const pts = Float32Array.from({ length: cells * cells * cells * 4 }, () => r());
  const cell = (x: number, y: number, z: number) => ((((z % cells) + cells) % cells) * cells * cells + (((y % cells) + cells) % cells) * cells + (((x % cells) + cells) % cells)) * 4;
  const value = new Float32Array(size * size * size);
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const px = (x / size) * cells;
        const py = (y / size) * cells;
        const pz = (z / size) * cells;
        const ix = Math.floor(px);
        const iy = Math.floor(py);
        const iz = Math.floor(pz);
        let out: number;
        if (cellular) {
          let best = 9;
          for (let dz = -1; dz <= 1; dz++)
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const k = cell(ix + dx, iy + dy, iz + dz);
                const d = (ix + dx + pts[k]! - px) ** 2 + (iy + dy + pts[k + 1]! - py) ** 2 + (iz + dz + pts[k + 2]! - pz) ** 2;
                if (d < best) best = d;
              }
          out = 1 - Math.min(1, Math.sqrt(best));
        } else {
          let fx = px - ix;
          let fy = py - iy;
          let fz = pz - iz;
          fx = fx * fx * (3 - 2 * fx);
          fy = fy * fy * (3 - 2 * fy);
          fz = fz * fz * (3 - 2 * fz);
          const h = (a: number, b: number, c: number) => pts[cell(ix + a, iy + b, iz + c) + 3]!;
          const l = (a: number, b: number, t: number) => a + (b - a) * t;
          out = l(l(l(h(0, 0, 0), h(1, 0, 0), fx), l(h(0, 1, 0), h(1, 1, 0), fx), fy), l(l(h(0, 0, 1), h(1, 0, 1), fx), l(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
        }
        value[z * size * size + y * size + x] = out;
      }
  const get = (x: number, y: number, z: number) => value[((z + size) % size) * size * size + ((y + size) % size) * size + ((x + size) % size)]!;
  const out = new Uint8Array(size * size * size * 4);
  const k = size / cells / 2.4;
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const o = (z * size * size + y * size + x) * 4;
        out[o] = Math.round(get(x, y, z) * 255);
        out[o + 1] = Math.round(clamp(0.5 + (get(x + 1, y, z) - get(x - 1, y, z)) * 0.5 * k, 0, 1) * 255);
        out[o + 2] = Math.round(clamp(0.5 + (get(x, y + 1, z) - get(x, y - 1, z)) * 0.5 * k, 0, 1) * 255);
        out[o + 3] = Math.round(clamp(0.5 + (get(x, y, z + 1) - get(x, y, z - 1)) * 0.5 * k, 0, 1) * 255);
      }
  return out;
}
