/**
 * The drawing kit every piece of Glam art shares (Phase 25, W3): seeded random numbers, colour helpers, a tiny SVG
 * path interpreter (so art never needs `Path2D`, which workers and tests may lack), shape builders that return path
 * data, and `Pen`, which draws a sticker twice: first its silhouette as a white die-cut rim with a soft shadow, then
 * its coloured bodies with a gentle gradient and outline, then the details (eyes, shines, sparkles).
 *
 * Everything is deterministic: seeded generators only, never the global random or any clock.
 */
import type { ArtContext, StickerArt } from "./types";

/** The app's UI font stack (frames' text). */
export const UI_FONT = '"Geist Variable", system-ui, -apple-system, "Segoe UI", sans-serif';

// ---------------------------------------------------------------------------------------------------------------
// Random numbers
// ---------------------------------------------------------------------------------------------------------------

/** mulberry32: a small seeded generator returning 0..1. */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit hash of any numbers (order matters). */
export function hashN(...n: number[]): number {
  let h = 2166136261 >>> 0;
  for (const v of n) {
    let x = Math.floor(v) | 0;
    for (let i = 0; i < 4; i++) {
      h ^= x & 0xff;
      h = Math.imul(h, 16777619) >>> 0;
      x >>>= 8;
    }
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return h >>> 0;
}

/** A 32-bit hash of a string. */
export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Colour
// ---------------------------------------------------------------------------------------------------------------

export type RGB3 = [number, number, number];

/** "#rgb" / "#rrggbb" to 0..255 channels (anything else is mid grey). */
export function parseHex(h: string): RGB3 {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(h.trim());
  if (!m) return [128, 128, 128];
  let s = m[1] as string;
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  const n = parseInt(s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex(c: readonly number[]): string {
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${k(c[0] ?? 0)}${k(c[1] ?? 0)}${k(c[2] ?? 0)}`;
}

/** Linear mix of two hex colours in sRGB. */
export function mixHex(a: string, b: string, t: number): string {
  const A = parseHex(a), B = parseHex(b);
  return toHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
}

/** t > 0 lightens towards white, t < 0 deepens towards a warm plum (keeps colours juicy, not grey). */
export function shade(hex: string, t: number): string {
  return t >= 0 ? mixHex(hex, "#ffffff", Math.min(1, t)) : mixHex(hex, "#3a1440", Math.min(1, -t));
}

/** rgba() string from a hex colour. */
export function alpha(hex: string, a: number): string {
  const c = parseHex(hex);
  return `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;
}

/** The colour at `i` of `colors`, else `fallback`. */
export function pick(colors: readonly string[], i: number, fallback: string): string {
  const c = colors[i];
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : fallback;
}

/** HSL (h 0..360, s/l 0..1) to hex. */
export function hsl(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

// ---------------------------------------------------------------------------------------------------------------
// SVG-ish paths
// ---------------------------------------------------------------------------------------------------------------

type Op = readonly [string, ...number[]];
interface Parsed {
  ops: Op[];
  box: [number, number, number, number];
}
const parsed = new Map<string, Parsed>();
const NUM = /[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi;
const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, z: 0 };

/** Parses path data (M L H V C S Q T Z, absolute and relative; no arcs) into absolute ops. */
export function parsePath(d: string): Parsed {
  const hit = parsed.get(d);
  if (hit) return hit;
  const ops: Op[] = [];
  let x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lqx = 0, lqy = 0, prev = "";
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const see = (px: number, py: number) => {
    if (px < box[0]) box[0] = px;
    if (py < box[1]) box[1] = py;
    if (px > box[2]) box[2] = px;
    if (py > box[3]) box[3] = py;
  };
  const re = /([a-zA-Z])([^a-zA-Z]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const cmd = m[1] as string;
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;
    const n = ARGS[lower];
    if (n === undefined) continue;
    const nums = (m[2] as string).match(NUM)?.map(Number) ?? [];
    if (lower === "z") {
      ops.push(["Z"]);
      x = sx; y = sy; prev = "z";
      continue;
    }
    for (let i = 0; i + n <= nums.length; i += n) {
      const a = nums.slice(i, i + n);
      const ox = rel ? x : 0, oy = rel ? y : 0;
      switch (lower) {
        case "m":
          if (i === 0) {
            x = (a[0] as number) + ox; y = (a[1] as number) + oy; sx = x; sy = y;
            ops.push(["M", x, y]);
          } else {
            x = (a[0] as number) + ox; y = (a[1] as number) + oy;
            ops.push(["L", x, y]);
          }
          see(x, y);
          break;
        case "l":
          x = (a[0] as number) + ox; y = (a[1] as number) + oy;
          ops.push(["L", x, y]); see(x, y);
          break;
        case "h":
          x = (a[0] as number) + ox; ops.push(["L", x, y]); see(x, y);
          break;
        case "v":
          y = (a[0] as number) + oy; ops.push(["L", x, y]); see(x, y);
          break;
        case "c": {
          const x1 = (a[0] as number) + ox, y1 = (a[1] as number) + oy, x2 = (a[2] as number) + ox, y2 = (a[3] as number) + oy;
          x = (a[4] as number) + ox; y = (a[5] as number) + oy;
          ops.push(["C", x1, y1, x2, y2, x, y]); see(x1, y1); see(x2, y2); see(x, y);
          lcx = x2; lcy = y2;
          break;
        }
        case "s": {
          const x1 = prev === "c" || prev === "s" ? 2 * x - lcx : x, y1 = prev === "c" || prev === "s" ? 2 * y - lcy : y;
          const x2 = (a[0] as number) + ox, y2 = (a[1] as number) + oy;
          x = (a[2] as number) + ox; y = (a[3] as number) + oy;
          ops.push(["C", x1, y1, x2, y2, x, y]); see(x1, y1); see(x2, y2); see(x, y);
          lcx = x2; lcy = y2;
          break;
        }
        case "q": {
          const x1 = (a[0] as number) + ox, y1 = (a[1] as number) + oy;
          x = (a[2] as number) + ox; y = (a[3] as number) + oy;
          ops.push(["Q", x1, y1, x, y]); see(x1, y1); see(x, y);
          lqx = x1; lqy = y1;
          break;
        }
        case "t": {
          const x1 = prev === "q" || prev === "t" ? 2 * x - lqx : x, y1 = prev === "q" || prev === "t" ? 2 * y - lqy : y;
          x = (a[0] as number) + ox; y = (a[1] as number) + oy;
          ops.push(["Q", x1, y1, x, y]); see(x1, y1); see(x, y);
          lqx = x1; lqy = y1;
          break;
        }
      }
      prev = lower === "m" || lower === "l" || lower === "h" || lower === "v" ? "l" : lower;
    }
  }
  if (!Number.isFinite(box[0])) box.splice(0, 4, 0, 0, 0, 0);
  const out = { ops, box };
  if (parsed.size > 4000) parsed.clear();
  parsed.set(d, out);
  return out;
}

/** Starts a new path on ctx from path data (fill/stroke it yourself); `begin` false adds a sub-path to the current one. */
export function trace(ctx: ArtContext, d: string, begin = true): [number, number, number, number] {
  const p = parsePath(d);
  if (begin) ctx.beginPath();
  for (const op of p.ops) {
    switch (op[0]) {
      case "M": ctx.moveTo(op[1] as number, op[2] as number); break;
      case "L": ctx.lineTo(op[1] as number, op[2] as number); break;
      case "C": ctx.bezierCurveTo(op[1] as number, op[2] as number, op[3] as number, op[4] as number, op[5] as number, op[6] as number); break;
      case "Q": ctx.quadraticCurveTo(op[1] as number, op[2] as number, op[3] as number, op[4] as number); break;
      case "Z": ctx.closePath(); break;
    }
  }
  return p.box;
}

// ---- shape builders (return path data) ----

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const KAPPA = 0.5522847498;

/** An ellipse, optionally rotated (degrees) about its centre. */
export function ell(cx: number, cy: number, rx: number, ry: number, rotDeg = 0): string {
  const a = (rotDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const P = (x: number, y: number) => `${f(cx + x * c - y * s)} ${f(cy + x * s + y * c)}`;
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return `M${P(rx, 0)} C${P(rx, ky)} ${P(kx, ry)} ${P(0, ry)} C${P(-kx, ry)} ${P(-rx, ky)} ${P(-rx, 0)} C${P(-rx, -ky)} ${P(-kx, -ry)} ${P(0, -ry)} C${P(kx, -ry)} ${P(rx, -ky)} ${P(rx, 0)} Z`;
}
export const circ = (cx: number, cy: number, r: number): string => ell(cx, cy, r, r);

/** A polygon through points. */
export function poly(pts: ReadonlyArray<readonly [number, number]>, close = true): string {
  return pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join("") + (close ? "Z" : "");
}

/** A polygon with every corner rounded by `r` (quadratic through the vertex): the "soft" look of the art. */
export function roundPoly(pts: ReadonlyArray<readonly [number, number]>, r: number): string {
  const n = pts.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const p = pts[i] as readonly [number, number];
    const a = pts[(i + n - 1) % n] as readonly [number, number];
    const b = pts[(i + 1) % n] as readonly [number, number];
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, db = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const ra = Math.min(r, da * 0.48), rb = Math.min(r, db * 0.48);
    const p1: [number, number] = [p[0] + ((a[0] - p[0]) / da) * ra, p[1] + ((a[1] - p[1]) / da) * ra];
    const p2: [number, number] = [p[0] + ((b[0] - p[0]) / db) * rb, p[1] + ((b[1] - p[1]) / db) * rb];
    d += `${i ? "L" : "M"}${f(p1[0])} ${f(p1[1])}Q${f(p[0])} ${f(p[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}

/** Star points (outer R, inner r, n points, first point at `rotDeg` from +x; −90 = up). */
export function starPts(cx: number, cy: number, R: number, r: number, n: number, rotDeg = -90): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const a = ((rotDeg + (i * 180) / n) * Math.PI) / 180;
    const rr = i % 2 === 0 ? R : r;
    out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return out;
}
/** A soft rounded star. */
export function star(cx: number, cy: number, R: number, r = R * 0.5, n = 5, rot = -90, round = R * 0.18): string {
  return roundPoly(starPts(cx, cy, R, r, n, rot), round);
}
/** A four-point sparkle with concave sides. */
export function sparkle4(cx: number, cy: number, R: number, k = 0.22): string {
  const r = R * k;
  return `M${f(cx)} ${f(cy - R)}Q${f(cx + r)} ${f(cy - r)} ${f(cx + R)} ${f(cy)}Q${f(cx + r)} ${f(cy + r)} ${f(cx)} ${f(cy + R)}Q${f(cx - r)} ${f(cy + r)} ${f(cx - R)} ${f(cy)}Q${f(cx - r)} ${f(cy - r)} ${f(cx)} ${f(cy - R)}Z`;
}
/** A heart centred at (cx, cy), about 2·s wide. */
export function heart(cx: number, cy: number, s: number): string {
  const P = (x: number, y: number) => `${f(cx + x * s)} ${f(cy + y * s)}`;
  return `M${P(0, 0.85)}C${P(-0.55, 0.45)} ${P(-1.05, 0.05)} ${P(-1.05, -0.35)}C${P(-1.05, -0.8)} ${P(-0.7, -1)} ${P(-0.45, -1)}C${P(-0.2, -1)} ${P(-0.05, -0.85)} ${P(0, -0.62)}C${P(0.05, -0.85)} ${P(0.2, -1)} ${P(0.45, -1)}C${P(0.7, -1)} ${P(1.05, -0.8)} ${P(1.05, -0.35)}C${P(1.05, 0.05)} ${P(0.55, 0.45)} ${P(0, 0.85)}Z`;
}
/** A rounded rectangle. */
export function rrect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.min(r, w / 2, h / 2);
  return `M${f(x + k)} ${f(y)}H${f(x + w - k)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + k)}V${f(y + h - k)}Q${f(x + w)} ${f(y + h)} ${f(x + w - k)} ${f(y + h)}H${f(x + k)}Q${f(x)} ${f(y + h)} ${f(x)} ${f(y + h - k)}V${f(y + k)}Q${f(x)} ${f(y)} ${f(x + k)} ${f(y)}Z`;
}
/** A smooth closed (or open) curve through points (Catmull-Rom → cubic). */
export function smooth(pts: ReadonlyArray<readonly [number, number]>, closed = true, tension = 0.5): string {
  const n = pts.length;
  if (n < 3) return poly(pts, closed);
  const at = (i: number) => pts[closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))] as readonly [number, number];
  let d = `M${f((pts[0] as readonly [number, number])[0])} ${f((pts[0] as readonly [number, number])[1])}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const t = tension / 3 * 2;
    d += `C${f(p1[0] + ((p2[0] - p0[0]) * t) / 2)} ${f(p1[1] + ((p2[1] - p0[1]) * t) / 2)} ${f(p2[0] - ((p3[0] - p1[0]) * t) / 2)} ${f(p2[1] - ((p3[1] - p1[1]) * t) / 2)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + (closed ? "Z" : "");
}
/** A cloud: a row of overlapping bumps on a flat-ish bottom (as one outline). */
export function cloud(cx: number, cy: number, w: number, h: number): string {
  const x0 = cx - w / 2, y1 = cy + h / 2;
  const P = (x: number, y: number) => `${f(x0 + x * w)} ${f(y1 - y * h)}`;
  return `M${P(0.16, 0)}C${P(-0.08, 0)} ${P(-0.06, 0.52)} ${P(0.16, 0.5)}C${P(0.1, 0.9)} ${P(0.4, 1.05)} ${P(0.5, 0.78)}C${P(0.6, 1.05)} ${P(0.92, 0.9)} ${P(0.84, 0.5)}C${P(1.07, 0.5)} ${P(1.08, 0)} ${P(0.84, 0)}Z`;
}
/** A leaf / petal shape from (x0,y0) to (x1,y1) with half-width `w`. */
export function leaf(x0: number, y0: number, x1: number, y1: number, w: number): string {
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
  const nx = (-dy / L) * w, ny = (dx / L) * w;
  return `M${f(x0)} ${f(y0)}C${f(mx + nx - dx * 0.2)} ${f(my + ny - dy * 0.2)} ${f(mx + nx + dx * 0.2)} ${f(my + ny + dy * 0.2)} ${f(x1)} ${f(y1)}C${f(mx - nx + dx * 0.2)} ${f(my - ny + dy * 0.2)} ${f(mx - nx - dx * 0.2)} ${f(my - ny - dy * 0.2)} ${f(x0)} ${f(y0)}Z`;
}
/** A bubble of ellipse + tail (speech bubble outline). */
export function speech(cx: number, cy: number, rx: number, ry: number, tailX: number, tailY: number): string {
  const e = ell(cx, cy, rx, ry);
  return `${e}M${f(cx - rx * 0.35)} ${f(cy + ry * 0.8)}L${f(tailX)} ${f(tailY)}L${f(cx + rx * 0.05)} ${f(cy + ry * 0.98)}Z`;
}

// ---------------------------------------------------------------------------------------------------------------
// Pen: draws a sticker as rim → bodies → details
// ---------------------------------------------------------------------------------------------------------------

export interface BodyOpts {
  /** Outline colour (default: a deeper shade of the fill); false = none. */
  outline?: string | false;
  outlineW?: number;
  /** Gradient strength (default 1; 0 = flat). */
  grad?: number;
  /** Fill is a pattern/gradient the caller made (skips the automatic gradient). */
  raw?: string | CanvasGradient;
}

export class Pen {
  constructor(
    readonly ctx: ArtContext,
    /** True while drawing the die-cut silhouette. */
    readonly rim: boolean,
    /** Rim half-width in art units. */
    readonly rimW: number,
  ) {}

  /** A coloured, shaded body part: part of the die-cut silhouette. */
  body(d: string, fill: string, o: BodyOpts = {}): this {
    const ctx = this.ctx;
    const box = trace(ctx, d);
    if (this.rim) {
      ctx.lineJoin = "round";
      ctx.lineWidth = this.rimW * 2;
      ctx.strokeStyle = "#ffffff";
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.stroke();
      return this;
    }
    const k = o.grad ?? 1;
    if (o.raw !== undefined) {
      ctx.fillStyle = o.raw;
    } else if (k > 0) {
      const g = ctx.createLinearGradient(0, box[1], 0, box[3]);
      g.addColorStop(0, shade(fill, 0.26 * k));
      g.addColorStop(0.55, fill);
      g.addColorStop(1, shade(fill, -0.14 * k));
      ctx.fillStyle = g;
    } else {
      ctx.fillStyle = fill;
    }
    ctx.fill();
    if (o.outline !== false) {
      ctx.lineJoin = "round";
      ctx.lineWidth = o.outlineW ?? 1.3;
      ctx.strokeStyle = o.outline ?? shade(fill, -0.34);
      ctx.stroke();
    }
    return this;
  }

  /** A stroked curve that is part of the silhouette (thin shapes: outlines, rainbows, tails). */
  strokeBody(d: string, color: string, w: number, o: { cap?: CanvasLineCap; outline?: boolean } = {}): this {
    const ctx = this.ctx;
    trace(ctx, d);
    ctx.lineJoin = "round";
    ctx.lineCap = o.cap ?? "round";
    if (this.rim) {
      ctx.lineWidth = w + this.rimW * 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      return this;
    }
    if (o.outline !== false) {
      ctx.lineWidth = w + 2.2;
      ctx.strokeStyle = shade(color, -0.34);
      ctx.stroke();
    }
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.stroke();
    return this;
  }

  /** Anything drawn only in the colour pass (not part of the silhouette). */
  detail(fn: (c: ArtContext) => void): this {
    if (this.rim) return this;
    this.ctx.save();
    fn(this.ctx);
    this.ctx.restore();
    return this;
  }

  /** A fill without outline or gradient. */
  fill(d: string, color: string, a = 1): this {
    return this.detail((c) => {
      trace(c, d);
      c.globalAlpha = a;
      c.fillStyle = color;
      c.fill();
    });
  }

  /** A stroke (round caps). */
  line(d: string, color: string, w: number, a = 1): this {
    return this.detail((c) => {
      trace(c, d);
      c.globalAlpha = a;
      c.lineCap = "round";
      c.lineJoin = "round";
      c.lineWidth = w;
      c.strokeStyle = color;
      c.stroke();
    });
  }

  /** A soft glossy highlight. */
  shine(cx: number, cy: number, rx: number, ry: number, rot = -30, a = 0.6): this {
    return this.fill(ell(cx, cy, rx, ry, rot), "#ffffff", a);
  }

  dot(cx: number, cy: number, r: number, color: string, a = 1): this {
    return this.fill(circ(cx, cy, r), color, a);
  }

  /** Kawaii eyes: two dark dots with a white glint each. */
  eyes(cx: number, cy: number, gap: number, r = 2.6, color = "#3a2438"): this {
    for (const sx of [-1, 1]) {
      this.dot(cx + (sx * gap) / 2, cy, r, color);
      this.dot(cx + (sx * gap) / 2 - r * 0.32, cy - r * 0.34, r * 0.38, "#ffffff");
    }
    return this;
  }

  /** Soft blush ovals. */
  blush(cx: number, cy: number, gap: number, r = 3.4, color = "#ff7aa8", a = 0.5): this {
    for (const sx of [-1, 1]) this.fill(ell(cx + (sx * gap) / 2, cy, r * 1.25, r * 0.8), color, a);
    return this;
  }

  /** A small smile. */
  smile(cx: number, cy: number, w: number, color = "#3a2438", lw = 1.3): this {
    return this.line(`M${f(cx - w / 2)} ${f(cy)}Q${f(cx)} ${f(cy + w * 0.55)} ${f(cx + w / 2)} ${f(cy)}`, color, lw);
  }

  /** A tiny white four-point sparkle. */
  twinkle(cx: number, cy: number, r: number, color = "#ffffff", a = 1): this {
    return this.fill(sparkle4(cx, cy, r, 0.2), color, a);
  }
}

/** The die-cut rim half-width in art units (a 100-unit box). */
export const RIM = 2.6;

/** What an art function receives. */
export type StickerFn = (p: Pen, c: string[], rand: () => number) => void;

export interface StickerSpec {
  id: string;
  label: string;
  group: string;
  defaults: string[];
  anchorY?: number;
  art: StickerFn;
  /** Drawn as a whole pair (glasses, whiskers…): a paired anchor places it once, centred. */
  pair?: boolean;
  /** No white rim (outline-only art that is already light). */
  noRim?: boolean;
}

/** The ids of stickers drawn as a pair (see `isPairArt`). */
export const PAIR_STICKERS = new Set<string>();

/** Builds a StickerArt from a Pen function: rim + shadow first, then the colours. Drawn in a 100-unit box. */
export function sticker(spec: StickerSpec): StickerArt {
  if (spec.pair) PAIR_STICKERS.add(spec.id);
  return {
    id: spec.id,
    label: spec.label,
    group: spec.group,
    slots: spec.defaults.length,
    defaults: spec.defaults,
    anchorY: spec.anchorY ?? 0.5,
    draw(ctx, size, colors, seed) {
      const cols = spec.defaults.map((d, i) => pick(colors, i, d));
      ctx.save();
      ctx.scale(size / 100, size / 100);
      if (!spec.noRim) {
        // Silhouette first, behind everything, with a soft drop shadow.
        ctx.save();
        ctx.globalCompositeOperation = "destination-over";
        ctx.shadowColor = "rgba(60,20,70,0.28)";
        ctx.shadowBlur = size * 0.02;
        ctx.shadowOffsetY = size * 0.008;
        spec.art(new Pen(ctx, true, RIM), cols, rng(seed ^ hashStr(spec.id)));
        ctx.restore();
      }
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      spec.art(new Pen(ctx, false, RIM), cols, rng(seed ^ hashStr(spec.id)));
      ctx.restore();
    },
  };
}
