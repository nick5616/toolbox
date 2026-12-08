/**
 * The region atlas (SPEC §5.3): the face's regions rasterised in canonical UV space, once per context. Three RGBA8
 * textures of 1024² (twelve channels), sampled with the canonical UVs meshDraw writes for each pixel.
 *
 *   A: r lips (outer outline; the mouth opening is cut at draw time)  g eye-shadow zone (lid to brow bone)
 *      b brows                                                       a nostrils
 *   B: r contour bands (hollows, jaw, hairline, nose sides)          g highlight zones (forehead, nose bridge,
 *      b heart-shaped blush                                             cheekbones, chin, cupid's bow)
 *      a forehead
 *   C: r blush "apple"  g blush "draped"  b blush "nose"  a blush "lifted"
 *
 * Canvas row = (1 − v) × size (v up), so shaders sample at (u, 1 − v). Shapes are described in canonical centimetres
 * (x right, y up, the model's frame) and mapped to UV through the mesh triangles, so they follow the model. The
 * description (`atlasOps`) is pure and tested; only `rasteriseRegionAtlas` needs a canvas.
 */
import { CANONICAL_POSITIONS, CANONICAL_UVS, TRIANGLES } from "./mesh";
import * as R from "./regions";

export const ATLAS_SIZE = 1024;
/** 1 cm of the canonical face in UV units (the face is ~15.3 cm wide for u 0..1). */
const CM = 1 / 15.4;

export type CPt = [number, number];

/** UV (v up) of a canonical (x, y) cm on the front of the face (null outside the mesh). */
export function uvFromCanonical(x: number, y: number): [number, number] | null {
  let best: [number, number] | null = null;
  let bestZ = -Infinity;
  const P = CANONICAL_POSITIONS, U = CANONICAL_UVS;
  for (let t = 0; t < TRIANGLES.length; t += 3) {
    const a = TRIANGLES[t] as number, b = TRIANGLES[t + 1] as number, c = TRIANGLES[t + 2] as number;
    const ax = P[a * 3] as number, ay = P[a * 3 + 1] as number;
    const bx = P[b * 3] as number, by = P[b * 3 + 1] as number;
    const cx = P[c * 3] as number, cy = P[c * 3 + 1] as number;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const z = l1 * (P[a * 3 + 2] as number) + l2 * (P[b * 3 + 2] as number) + l3 * (P[c * 3 + 2] as number);
    if (z > bestZ) {
      bestZ = z;
      best = [l1 * (U[a * 2] as number) + l2 * (U[b * 2] as number) + l3 * (U[c * 2] as number), l1 * (U[a * 2 + 1] as number) + l2 * (U[b * 2 + 1] as number) + l3 * (U[c * 2 + 1] as number)];
    }
  }
  return best;
}

export type AtlasOp =
  | { kind: "poly"; pts: CPt[] }
  | { kind: "stroke"; pts: CPt[]; w: number }
  | { kind: "ellipse"; c: CPt; rx: number; ry: number; rot: number }
  | { kind: "uvpoly"; pts: Array<[number, number]> }
  | { kind: "uvdot"; pts: Array<[number, number]>; r: number };

export interface AtlasChannel {
  /** 0..11: atlas = floor(ch / 4) (A, B, C), component = ch % 4. */
  ch: number;
  name: string;
  blur: number;
  ops: AtlasOp[];
}

const mirrorPts = (p: CPt[]): CPt[] => p.map(([x, y]) => [-x, y]);
const both = (op: AtlasOp): AtlasOp[] => {
  switch (op.kind) {
    case "poly":
      return [op, { kind: "poly", pts: mirrorPts(op.pts) }];
    case "stroke":
      return [op, { kind: "stroke", pts: mirrorPts(op.pts), w: op.w }];
    case "ellipse":
      return [op, { kind: "ellipse", c: [-op.c[0], op.c[1]], rx: op.rx, ry: op.ry, rot: -op.rot }];
    default:
      return [op];
  }
};

const heart = (cx: number, cy: number, s: number): CPt[] => {
  const pts: CPt[] = [];
  for (let i = 0; i < 40; i++) {
    const t = (i / 40) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([cx + (x / 17) * s, cy + (y / 17) * s]);
  }
  return pts;
};

/** The atlas's shapes, per channel. */
export function atlasOps(): AtlasChannel[] {
  const uvLoop = (ids: readonly number[]): AtlasOp => ({ kind: "uvpoly", pts: R.uvPath(ids) });
  const ch = (c: number, name: string, blur: number, ops: AtlasOp[]): AtlasChannel => ({ ch: c, name, blur, ops });
  return [
    ch(0, "lips", 1.2, [uvLoop(R.LIPS_OUTER)]),
    ch(1, "eyeZone", 3, [uvLoop([...R.LID_UPPER_RIGHT, ...[...R.BROW_LOWER_RIGHT].reverse()]), uvLoop([...R.LID_UPPER_LEFT, ...[...R.BROW_LOWER_LEFT].reverse()])]),
    ch(2, "brows", 1.5, [uvLoop(R.BROW_RIGHT), uvLoop(R.BROW_LEFT)]),
    ch(3, "nostrils", 1.5, [{ kind: "uvdot", pts: [...R.NOSE_WINGS_RIGHT, ...R.NOSE_WINGS_LEFT].map((i) => R.uvOf(i)), r: 0.014 }]),
    ch(4, "contour", 14, [
      ...both({ kind: "stroke", pts: [[-7.2, -1.7], [-5.8, -2.9], [-4.3, -3.6]], w: 1.5 }),
      ...both({ kind: "stroke", pts: [[-5.4, -5.4], [-4.2, -7.0], [-2.4, -8.4]], w: 1.0 }),
      { kind: "stroke", pts: [[-5.2, 6.6], [-2.8, 7.6], [0, 7.9], [2.8, 7.6], [5.2, 6.6]], w: 1.8 },
      ...both({ kind: "stroke", pts: [[-1.0, 3.0], [-1.45, 0.4], [-1.7, -0.9]], w: 0.55 }),
    ]),
    ch(5, "highlight", 10, [
      { kind: "ellipse", c: [0, 6.1], rx: 2.4, ry: 1.5, rot: 0 },
      { kind: "stroke", pts: [[0, 3.6], [0, 0.4], [0, -0.3]], w: 0.8 },
      ...both({ kind: "ellipse", c: [-5.2, 0.1], rx: 1.9, ry: 0.65, rot: 0.25 }),
      { kind: "ellipse", c: [0, -8.1], rx: 1.4, ry: 0.8, rot: 0 },
      { kind: "ellipse", c: [0, -2.75], rx: 0.9, ry: 0.35, rot: 0 },
    ]),
    ch(6, "heartBlush", 6, [...both({ kind: "poly", pts: heart(-4.7, -0.5, 3.0) })]),
    ch(7, "forehead", 18, [{ kind: "ellipse", c: [0, 5.8], rx: 4.4, ry: 2.6, rot: 0 }]),
    ch(8, "blushApple", 22, [...both({ kind: "ellipse", c: [-4.7, -0.7], rx: 2.3, ry: 1.8, rot: 0 })]),
    ch(9, "blushDraped", 22, [...both({ kind: "stroke", pts: [[-3.6, -1.1], [-5.4, 0.2], [-7.0, 2.1]], w: 2.4 })]),
    ch(10, "blushNose", 20, [{ kind: "stroke", pts: [[-5.8, 0.0], [-2.8, 0.55], [0, 0.55], [2.8, 0.55], [5.8, 0.0]], w: 1.7 }]),
    ch(11, "blushLifted", 22, [...both({ kind: "ellipse", c: [-5.7, 1.3], rx: 2.2, ry: 1.0, rot: 0.5 })]),
  ];
}

/** The ops' points in UV (v up), for tests and the rasteriser. */
export function opUvPoints(op: AtlasOp): Array<[number, number] | null> {
  switch (op.kind) {
    case "poly":
    case "stroke":
      return op.pts.map(([x, y]) => uvFromCanonical(x, y));
    case "ellipse":
      return [uvFromCanonical(op.c[0], op.c[1])];
    default:
      return op.pts;
  }
}

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
type Canvas2D = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(size: number): Canvas2D {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(size, size);
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  return c;
}

/** Draws one op, white on the context (canvas y = (1 − v) × size). */
function drawOp(ctx: Ctx2D, op: AtlasOp, S: number): void {
  const px = (uv: [number, number]): [number, number] => [uv[0] * S, (1 - uv[1]) * S];
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  switch (op.kind) {
    case "uvpoly": {
      ctx.beginPath();
      op.pts.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      return;
    }
    case "uvdot": {
      for (const p of op.pts) {
        const [x, y] = px(p);
        ctx.beginPath();
        ctx.arc(x, y, op.r * S, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }
    case "poly": {
      const pts = op.pts.map(([x, y]) => uvFromCanonical(x, y)).filter((p): p is [number, number] => p !== null);
      if (pts.length < 3) return;
      ctx.beginPath();
      pts.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      return;
    }
    case "stroke": {
      // Densify so the UV mapping follows the surface, then stroke.
      const dense: Array<[number, number]> = [];
      for (let i = 0; i + 1 < op.pts.length; i++) {
        const a = op.pts[i] as CPt, b = op.pts[i + 1] as CPt;
        for (let k = 0; k < 8; k++) {
          const t = k / 8;
          const uv = uvFromCanonical(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
          if (uv) dense.push(uv);
        }
      }
      const last = op.pts[op.pts.length - 1] as CPt;
      const lu = uvFromCanonical(last[0], last[1]);
      if (lu) dense.push(lu);
      if (dense.length < 2) return;
      ctx.lineWidth = op.w * CM * S;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      dense.forEach((p, i) => {
        const [x, y] = px(p);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      return;
    }
    case "ellipse": {
      const poly: CPt[] = [];
      for (let i = 0; i < 36; i++) {
        const t = (i / 36) * Math.PI * 2;
        const ex = Math.cos(t) * op.rx, ey = Math.sin(t) * op.ry;
        poly.push([op.c[0] + ex * Math.cos(op.rot) - ey * Math.sin(op.rot), op.c[1] + ex * Math.sin(op.rot) + ey * Math.cos(op.rot)]);
      }
      drawOp(ctx, { kind: "poly", pts: poly }, S);
      return;
    }
  }
}

/** The three RGBA8 atlas images (size × size × 4 each). Needs a 2-D canvas (OffscreenCanvas or the DOM). */
export function rasteriseRegionAtlas(size = ATLAS_SIZE): [Uint8Array, Uint8Array, Uint8Array] {
  const raw = makeCanvas(size);
  const blurred = makeCanvas(size);
  const rc = raw.getContext("2d", { willReadFrequently: true }) as Ctx2D;
  const bc = blurred.getContext("2d", { willReadFrequently: true }) as Ctx2D;
  const atlases: [Uint8Array, Uint8Array, Uint8Array] = [new Uint8Array(size * size * 4), new Uint8Array(size * size * 4), new Uint8Array(size * size * 4)];
  for (const chn of atlasOps()) {
    rc.clearRect(0, 0, size, size);
    for (const op of chn.ops) drawOp(rc, op, size);
    bc.clearRect(0, 0, size, size);
    bc.filter = chn.blur > 0 ? `blur(${chn.blur * (size / 1024)}px)` : "none";
    bc.drawImage(raw as CanvasImageSource, 0, 0);
    bc.filter = "none";
    const data = bc.getImageData(0, 0, size, size).data;
    const out = atlases[Math.floor(chn.ch / 4)] as Uint8Array;
    const comp = chn.ch % 4;
    for (let i = 0; i < size * size; i++) out[i * 4 + comp] = data[i * 4 + 3] as number;
  }
  return atlases;
}
