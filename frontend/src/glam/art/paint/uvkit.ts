/**
 * Face-paint drawing helpers in canonical UV space. A design is drawn on a size × size square where the canvas x is
 * u × size and the canvas y is (1 − v) × size, so it lines up with `CANONICAL_UVS` in glam/face/mesh.ts. Positions
 * come from the mesh itself (named landmarks), so every design sits where the face's features really are.
 */
import { CANONICAL_UVS } from "../../face/mesh";
import { alpha, ell, hashN, rng, shade, type RGB3 } from "../kit";
import type { ArtContext, PaintArt } from "../types";

export { alpha, ell, hashN, rng, shade };
export type { RGB3 };

/** A point in UV (u right, v up). */
export type UV = readonly [number, number];

/** The UV of landmark `i`. */
export function lm(i: number): UV {
  return [CANONICAL_UVS[i * 2] as number, CANONICAL_UVS[i * 2 + 1] as number];
}
function avg(...ids: number[]): UV {
  let u = 0, v = 0;
  for (const i of ids) {
    const p = lm(i);
    u += p[0];
    v += p[1];
  }
  return [u / ids.length, v / ids.length];
}
/** Mirrors a UV across the face's midline. */
export const mirrorUV = (p: UV): UV => [1 - p[0], p[1]];

/** Named places on the face, in UV. "R" is the person's right = image left = small u. */
export const F = {
  eyeR: avg(33, 133, 159, 145),
  eyeL: avg(263, 362, 386, 374),
  eyeOuterR: lm(33),
  eyeOuterL: lm(263),
  eyeInnerR: lm(133),
  eyeInnerL: lm(362),
  lidTopR: lm(159),
  lidTopL: lm(386),
  lidLowR: lm(145),
  lidLowL: lm(374),
  browR: avg(105, 66, 107),
  browL: avg(334, 296, 336),
  browOuterR: lm(70),
  browOuterL: lm(300),
  browInnerR: lm(107),
  browInnerL: lm(336),
  noseTip: lm(1),
  noseBridge: lm(168),
  noseBase: lm(2),
  nostrilR: lm(98),
  nostrilL: lm(327),
  mouth: avg(13, 14),
  mouthR: lm(61),
  mouthL: lm(291),
  chin: lm(152),
  forehead: avg(9, 10, 151),
  foreheadTop: lm(10),
  cheekR: avg(50, 205, 116),
  cheekL: avg(280, 425, 345),
  cheekBoneR: lm(116),
  cheekBoneL: lm(345),
  templeR: lm(127),
  templeL: lm(356),
  jawR: lm(172),
  jawL: lm(397),
  /** Face-width unit in UV: the eyes' centre distance. */
  eyeGap: 0,
};
F.eyeGap = F.eyeL[0] - F.eyeR[0];

/** Pixel position on a size × size paint canvas. */
export function px(p: UV, size: number): [number, number] {
  return [p[0] * size, (1 - p[1]) * size];
}

/** The design's drawing frame: `u(…)` converts UV to pixels. */
export interface Brush {
  ctx: ArtContext;
  size: number;
  rand: () => number;
  /** UV → canvas pixels. */
  at(p: UV): [number, number];
  /** A UV length (along u) → pixels. */
  len(l: number): number;
}

export function brush(ctx: ArtContext, size: number, seed: number, salt: number): Brush {
  return {
    ctx,
    size,
    rand: rng(hashN(seed, salt)),
    at: (p) => px(p, size),
    len: (l) => l * size,
  };
}

/** A design builder: a function drawing with a Brush and the (padded) colours. */
export type PaintFn = (b: Brush, c: string[]) => void;

export interface PaintSpec {
  id: string;
  label: string;
  group: string;
  defaults: string[];
  draw: PaintFn;
}

export function paint(s: PaintSpec): PaintArt {
  return {
    id: s.id,
    label: s.label,
    group: s.group,
    slots: s.defaults.length,
    defaults: s.defaults,
    draw(ctx, size, colors, seed) {
      const cols = s.defaults.map((d, i) => {
        const c = colors[i];
        return c && /^#[0-9a-f]{6}$/i.test(c) ? c : d;
      });
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      s.draw(brush(ctx, size, seed, hashN(...s.id.split("").map((ch) => ch.charCodeAt(0)))), cols);
      ctx.restore();
    },
  };
}

// ---- drawing helpers in UV ----

export function disc(b: Brush, p: UV, r: number, color: string, a = 1): void {
  const [x, y] = b.at(p);
  b.ctx.globalAlpha = a;
  b.ctx.fillStyle = color;
  b.ctx.beginPath();
  b.ctx.arc(x, y, b.len(r), 0, Math.PI * 2);
  b.ctx.fill();
  b.ctx.globalAlpha = 1;
}

/** A soft blob: a radial gradient from `color` at the centre to transparent. */
export function soft(b: Brush, p: UV, rx: number, ry: number, color: string, a = 1, rot = 0): void {
  const [x, y] = b.at(p);
  const c = b.ctx;
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.scale(1, ry / rx);
  const R = b.len(rx);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
  g.addColorStop(0, alpha(color, a));
  g.addColorStop(0.55, alpha(color, a * 0.55));
  g.addColorStop(1, alpha(color, 0));
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, R, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

export function strokeLine(b: Brush, pts: UV[], color: string, w: number, a = 1): void {
  const c = b.ctx;
  c.globalAlpha = a;
  c.strokeStyle = color;
  c.lineWidth = b.len(w);
  c.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = b.at(p);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.stroke();
  c.globalAlpha = 1;
}

/** A smooth stroke through UV points (quadratic mid-point smoothing). */
export function strokeCurve(b: Brush, pts: UV[], color: string, w: number, a = 1): void {
  if (pts.length < 3) return strokeLine(b, pts, color, w, a);
  const c = b.ctx;
  c.globalAlpha = a;
  c.strokeStyle = color;
  c.lineWidth = b.len(w);
  c.beginPath();
  const P = pts.map((p) => b.at(p));
  const first = P[0] as [number, number];
  c.moveTo(first[0], first[1]);
  for (let i = 1; i < P.length - 1; i++) {
    const p = P[i] as [number, number], q = P[i + 1] as [number, number];
    c.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
  }
  const l = P[P.length - 1] as [number, number];
  c.lineTo(l[0], l[1]);
  c.stroke();
  c.globalAlpha = 1;
}

export function fillPoly(b: Brush, pts: UV[], color: string, a = 1): void {
  const c = b.ctx;
  c.globalAlpha = a;
  c.fillStyle = color;
  c.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = b.at(p);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.closePath();
  c.fill();
  c.globalAlpha = 1;
}

/** A star in UV (r = outer radius in UV-u). */
export function starAt(b: Brush, p: UV, r: number, color: string, a = 1, n = 5, rot = -Math.PI / 2, inner = 0.45): void {
  const [x, y] = b.at(p);
  const c = b.ctx;
  c.globalAlpha = a;
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const ang = rot + (i * Math.PI) / n;
    const rr = b.len(r) * (i % 2 ? inner : 1);
    c.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
  }
  c.closePath();
  c.fill();
  c.globalAlpha = 1;
}

export function heartAt(b: Brush, p: UV, r: number, color: string, a = 1): void {
  const [x, y] = b.at(p);
  const c = b.ctx;
  const s = b.len(r);
  c.globalAlpha = a;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x, y + s * 0.85);
  c.bezierCurveTo(x - s * 0.55, y + s * 0.45, x - s * 1.05, y + s * 0.05, x - s * 1.05, y - s * 0.35);
  c.bezierCurveTo(x - s * 1.05, y - s * 0.8, x - s * 0.7, y - s, x - s * 0.45, y - s);
  c.bezierCurveTo(x - s * 0.2, y - s, x - s * 0.05, y - s * 0.85, x, y - s * 0.62);
  c.bezierCurveTo(x + s * 0.05, y - s * 0.85, x + s * 0.2, y - s, x + s * 0.45, y - s);
  c.bezierCurveTo(x + s * 0.7, y - s, x + s * 1.05, y - s * 0.8, x + s * 1.05, y - s * 0.35);
  c.bezierCurveTo(x + s * 1.05, y + s * 0.05, x + s * 0.55, y + s * 0.45, x, y + s * 0.85);
  c.closePath();
  c.fill();
  c.globalAlpha = 1;
}

export function sparkleAt(b: Brush, p: UV, r: number, color: string, a = 1): void {
  const [x, y] = b.at(p);
  const c = b.ctx;
  const R = b.len(r), k = R * 0.2;
  c.globalAlpha = a;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x, y - R);
  c.quadraticCurveTo(x + k, y - k, x + R, y);
  c.quadraticCurveTo(x + k, y + k, x, y + R);
  c.quadraticCurveTo(x - k, y + k, x - R, y);
  c.quadraticCurveTo(x - k, y - k, x, y - R);
  c.closePath();
  c.fill();
  c.globalAlpha = 1;
}

/** Runs `fn` for the right side, then for its mirror image (the left side). */
export function bothSides(_b: Brush, fn: (side: 1 | -1, m: (p: UV) => UV) => void): void {
  fn(1, (p) => p);
  fn(-1, mirrorUV);
}

/** A gem (rhinestone): a coloured disc with a facet highlight and a white glint. */
export function gem(b: Brush, p: UV, r: number, color: string): void {
  disc(b, p, r * 1.15, shade(color, -0.35), 1);
  disc(b, p, r, color, 1);
  disc(b, [p[0] - r * 0.25, p[1] + r * 0.25], r * 0.5, shade(color, 0.5), 0.85);
  disc(b, [p[0] - r * 0.35, p[1] + r * 0.4], r * 0.22, "#ffffff", 0.95);
}

/** A seeded point in an ellipse (UV), returning [u, v]. */
export function inEllipse(b: Brush, c: UV, rx: number, ry: number): UV {
  const a = b.rand() * Math.PI * 2, r = Math.sqrt(b.rand());
  return [c[0] + Math.cos(a) * r * rx, c[1] + Math.sin(a) * r * ry];
}
