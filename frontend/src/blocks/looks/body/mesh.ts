/**
 * The creature's triangles, sorted far to near by dropping them into depth
 * buckets. A vertex is x, y · r, g, b, a · u, v, material · nx, ny, nz.
 *
 * Materials (the integer part): 0 a soft line, 1 a round tube (lit like one),
 * 2 membrane (rim light, veins, pores; the fraction is how warty it is),
 * 3 a hard glossy plate, 4 a soft dot.
 */
import type { RGB } from "./genome";

export const STRIDE = 12;
export const enum Mat {
  Line = 0,
  Tube = 1,
  Membrane = 2,
  Plate = 3,
  Dot = 4,
}

/** A point on screen (px) with its depth (body radii, + towards you) and size factor. */
export interface Pt {
  x: number;
  y: number;
  z: number;
  k: number;
}

const BUCKETS = 12;
const ZMIN = -2.2;
const ZMAX = 2.2;

export class Mesh {
  private data: Float32Array[] = Array.from({ length: BUCKETS }, () => new Float32Array(STRIDE * 1024));
  private n = new Int32Array(BUCKETS);
  private out = new Float32Array(STRIDE * 8192);
  private cur = this.data[0]!;
  private b = 0;
  /** Scales every alpha (presence, focus). */
  alpha = 1;

  clear(): void {
    this.n.fill(0);
    this.alpha = 1;
  }

  private bucket(z: number, verts: number): void {
    const b = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((z - ZMIN) / (ZMAX - ZMIN)) * BUCKETS)));
    let d = this.data[b]!;
    const need = (this.n[b]! + verts) * STRIDE;
    if (need > d.length) {
      const bigger = new Float32Array(Math.max(need, d.length * 2));
      bigger.set(d);
      this.data[b] = d = bigger;
    }
    this.cur = d;
    this.b = b;
  }

  private v(x: number, y: number, c: RGB, a: number, u: number, w: number, mat: number, nx = 0, ny = 0, nz = 1): void {
    const o = this.n[this.b]!++ * STRIDE;
    const d = this.cur;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = c[0];
    d[o + 3] = c[1];
    d[o + 4] = c[2];
    d[o + 5] = a * this.alpha;
    d[o + 6] = u;
    d[o + 7] = w;
    d[o + 8] = mat;
    d[o + 9] = nx;
    d[o + 10] = ny;
    d[o + 11] = nz;
  }

  /** A strip along points; `w` px half widths, `a` alphas, one colour or one per point. */
  strip(pts: ReadonlyArray<Pt & { w: number; a: number }>, c: RGB | ((i: number) => RGB), mat: Mat = Mat.Tube): void {
    let px = 0;
    let py = 0;
    const col = typeof c === "function" ? c : () => c;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const a = pts[i ? i - 1 : 0]!;
      const b = pts[i + 1 < pts.length ? i + 1 : i]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (-(b.y - a.y) / len) * p.w;
      const ny = ((b.x - a.x) / len) * p.w;
      if (i) {
        const q = pts[i - 1]!;
        if (q.a > 0.002 || p.a > 0.002) {
          this.bucket((p.z + q.z) / 2, 6);
          const c0 = col(i - 1);
          const c1 = col(i);
          const u0 = (i - 1) / (pts.length - 1);
          const u1 = i / (pts.length - 1);
          this.v(q.x + px, q.y + py, c0, q.a, u0, 1, mat, px, py);
          this.v(q.x - px, q.y - py, c0, q.a, u0, -1, mat, px, py);
          this.v(p.x + nx, p.y + ny, c1, p.a, u1, 1, mat, nx, ny);
          this.v(p.x + nx, p.y + ny, c1, p.a, u1, 1, mat, nx, ny);
          this.v(q.x - px, q.y - py, c0, q.a, u0, -1, mat, px, py);
          this.v(p.x - nx, p.y - ny, c1, p.a, u1, -1, mat, nx, ny);
        }
      }
      px = nx;
      py = ny;
    }
  }

  /** A soft round light. */
  dot(p: Pt, r: number, c: RGB, a: number): void {
    if (a <= 0.003 || r <= 0) return;
    this.bucket(p.z, 6);
    const { x, y } = p;
    this.v(x - r, y - r, c, a, -1, -1, Mat.Dot);
    this.v(x + r, y - r, c, a, 1, -1, Mat.Dot);
    this.v(x + r, y + r, c, a, 1, 1, Mat.Dot);
    this.v(x - r, y - r, c, a, -1, -1, Mat.Dot);
    this.v(x + r, y + r, c, a, 1, 1, Mat.Dot);
    this.v(x - r, y + r, c, a, -1, 1, Mat.Dot);
  }

  /** A hard lens-shaped piece, `ax`/`ay` its long half axis, `bx`/`by` its short one. */
  plate(p: Pt, ax: number, ay: number, bx: number, by: number, c: RGB, a: number, shade = 1): void {
    if (a <= 0.003) return;
    this.bucket(p.z + 0.02, 6);
    const { x, y } = p;
    const m = Mat.Plate + Math.max(0, Math.min(0.99, shade));
    this.v(x - ax - bx, y - ay - by, c, a, -1, -1, m);
    this.v(x + ax - bx, y + ay - by, c, a, 1, -1, m);
    this.v(x + ax + bx, y + ay + by, c, a, 1, 1, m);
    this.v(x - ax - bx, y - ay - by, c, a, -1, -1, m);
    this.v(x + ax + bx, y + ay + by, c, a, 1, 1, m);
    this.v(x - ax + bx, y - ay + by, c, a, -1, 1, m);
  }

  /** One triangle of skin. */
  tri(a: Skin, b: Skin, c: Skin, rough: number): void {
    if (a.a < 0.003 && b.a < 0.003 && c.a < 0.003) return;
    this.bucket((a.z + b.z + c.z) / 3, 3);
    const m = Mat.Membrane + Math.max(0, Math.min(0.99, rough));
    this.v(a.x, a.y, a.c, a.a, a.u, a.v, m, a.nx, a.ny, a.nz);
    this.v(b.x, b.y, b.c, b.a, b.u, b.v, m, b.nx, b.ny, b.nz);
    this.v(c.x, c.y, c.c, c.a, c.u, c.v, m, c.nx, c.ny, c.nz);
  }

  /** All of it, far to near. The array is reused by the next frame. */
  finish(): { data: Float32Array; count: number } {
    let total = 0;
    for (let i = 0; i < BUCKETS; i++) total += this.n[i]!;
    if (total * STRIDE > this.out.length) this.out = new Float32Array(Math.ceil(total * 1.3) * STRIDE);
    let at = 0;
    for (let i = 0; i < BUCKETS; i++) {
      const len = this.n[i]! * STRIDE;
      this.out.set(this.data[i]!.subarray(0, len), at);
      at += len;
    }
    return { data: this.out, count: total };
  }
}

export interface Skin extends Pt {
  nx: number;
  ny: number;
  nz: number;
  u: number;
  v: number;
  c: RGB;
  a: number;
}
