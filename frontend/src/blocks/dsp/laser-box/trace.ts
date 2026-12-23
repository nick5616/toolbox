/**
 * The box, traced. One function for the sound and the picture, so what you see
 * is exactly what you hear: every wall or mirror the beam meets is an echo, the
 * distance it has travelled is how late, and where it met is left to right.
 * Allocation-free: it writes into arrays made once.
 */

export const BOX_W = 1.72;
export const BOX_H = 1;
/** Where the beam leaves the emitter. */
export const MUZZLE = 0.12;
export const MIRRORS: readonly [x: number, y: number][] = [
  [1.0, 0.19],
  [1.44, 0.72],
  [0.5, 0.82],
];
export const MIRROR_HALF = 0.14;
export const PRISM_R = 0.085;
/** White, then the prism's three: lows, mids, highs. */
export const enum Beam {
  White = 0,
  Low = 1,
  Mid = 2,
  High = 3,
}
export const MAX_HITS = 264;
export const MAX_SEGS = 280;
/** x0, y0, x1, y1, travelled at the start, beam, strength. */
export const SEG = 7;
/** x, y, travelled, beam, strength. */
export const HIT = 5;

export interface Box {
  /** Degrees, positive is down. */
  aim: number;
  /** 0 top .. 1 bottom. */
  height: number;
  /** Degrees. */
  turn: readonly number[];
  prismX: number;
  prismY: number;
  bounces: number;
  /** 0..1: how much light survives each bounce. */
  gloss: number;
}

export interface Trace {
  segs: Float32Array;
  hits: Float32Array;
  nSegs: number;
  nHits: number;
}

export const newTrace = (): Trace => ({ segs: new Float32Array(MAX_SEGS * SEG), hits: new Float32Array(MAX_HITS * HIT), nSegs: 0, nHits: 0 });

export const emitterY = (height: number): number => 0.08 + height * 0.84;
export const prismAt = (x: number, y: number): [number, number] => [0.3 + x * 1.2, 0.1 + y * 0.8];
export const keptPerBounce = (gloss: number): number => 0.55 + 0.43 * gloss;
/** How far the split beams fan, in radians. */
const FAN = [0, -0.34, 0.035, 0.39];

// rays waiting to be followed: x, y, angle, beam, travelled, strength, bounces
const stack = new Float64Array(7 * 4);

export function trace(box: Box, maxTravel: number, out: Trace): Trace {
  let nS = 0;
  let nH = 0;
  let top = 0;
  const put = (x: number, y: number, a: number, beam: number, d: number, g: number, n: number) => {
    const o = top++ * 7;
    stack[o] = x;
    stack[o + 1] = y;
    stack[o + 2] = a;
    stack[o + 3] = beam;
    stack[o + 4] = d;
    stack[o + 5] = g;
    stack[o + 6] = n;
  };
  const keep = keptPerBounce(box.gloss);
  const [px0, py0] = prismAt(box.prismX, box.prismY);
  const max = Math.max(1, Math.min(64, Math.round(box.bounces)));
  put(MUZZLE, emitterY(box.height), (box.aim * Math.PI) / 180, Beam.White, 0, 1, 0);
  while (top > 0) {
    const o = --top * 7;
    let x = stack[o]!;
    let y = stack[o + 1]!;
    let a = stack[o + 2]!;
    const beam = stack[o + 3]!;
    let d = stack[o + 4]!;
    let g = stack[o + 5]!;
    let bounce = stack[o + 6]!;
    let skip = -1;
    while (bounce < max && nS < MAX_SEGS && nH < MAX_HITS && g > 0.012 && d < maxTravel) {
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      // walls
      const tx = dx > 1e-9 ? (BOX_W - x) / dx : dx < -1e-9 ? -x / dx : 1e9;
      const ty = dy > 1e-9 ? (BOX_H - y) / dy : dy < -1e-9 ? -y / dy : 1e9;
      let best = Math.max(0, Math.min(tx, ty));
      let what = tx < ty ? 0 : 1;
      for (let i = 0; i < 3; i++) {
        if (skip === i) continue;
        const turn = (box.turn[i]! * Math.PI) / 180;
        const mx = Math.cos(turn);
        const my = Math.sin(turn);
        const det = dx * my - dy * mx;
        if (Math.abs(det) < 1e-6) continue;
        const ox = MIRRORS[i]![0] - x;
        const oy = MIRRORS[i]![1] - y;
        const s = (ox * my - oy * mx) / det;
        const u = (ox * dy - oy * dx) / det;
        if (s > 1e-4 && s < best && Math.abs(u) <= MIRROR_HALF) {
          best = s;
          what = 2 + i;
        }
      }
      if (beam === Beam.White) {
        const ox = px0 - x;
        const oy = py0 - y;
        const along = ox * dx + oy * dy;
        if (along > 0.02 && along < best && ox * ox + oy * oy - along * along < (PRISM_R * 0.8) ** 2) {
          best = along;
          what = 9;
        }
      }
      const s = nS++ * SEG;
      const nx = x + dx * best;
      const ny = y + dy * best;
      out.segs[s] = x;
      out.segs[s + 1] = y;
      out.segs[s + 2] = nx;
      out.segs[s + 3] = ny;
      out.segs[s + 4] = d;
      out.segs[s + 5] = beam;
      out.segs[s + 6] = g;
      d += best;
      x = nx;
      y = ny;
      if (what === 9) {
        // into the prism: three beams come out of the far side
        for (let c = 1; c <= 3; c++) put(x, y, a + FAN[c]!, c, d, g * 0.92, bounce);
        break;
      }
      if (d >= maxTravel) break;
      bounce++;
      const h = nH++ * HIT;
      out.hits[h] = x;
      out.hits[h + 1] = y;
      out.hits[h + 2] = d;
      out.hits[h + 3] = beam;
      out.hits[h + 4] = g;
      g *= keep;
      if (what === 0) {
        a = Math.PI - a;
        x = Math.min(BOX_W - 1e-6, Math.max(1e-6, x));
        skip = -1;
      } else if (what === 1) {
        a = -a;
        y = Math.min(BOX_H - 1e-6, Math.max(1e-6, y));
        skip = -1;
      } else {
        a = 2 * ((box.turn[what - 2]! * Math.PI) / 180) - a;
        skip = what - 2;
      }
    }
  }
  out.nSegs = nS;
  out.nHits = nH;
  return out;
}

/** Seconds for one unit of the box: `size` beats from the muzzle to the far wall. */
export const secondsPerUnit = (size: number, bpm: number): number => (size * (60 / Math.max(40, Math.min(240, bpm || 120)))) / (BOX_W - MUZZLE);
