/**
 * Per-face measurements the glam shaders read (SPEC §5.3/§5.4), computed once per payload on the CPU from the face
 * points and uploaded as an RGBA32F data texture (FEAT_W texels × MAX_FACES rows). All positions are ISOTROPIC photo
 * coordinates (x × aspect, y; y down), so lengths are real lengths.
 *
 * Texel layout (each texel is 4 floats; the same indices are the GLSL constants in glsl.ts):
 *   0 centre.xy, face height, inter-eye distance      1 box x0, y0, x1, y1
 *   2 up.xy, right.xy (unit; up points to the forehead) 3 yaw, pitch, roll (radians), present
 *   4 light.xy (unit, towards the light), face width    5 / 6 iris R / L: centre.xy, radius, 0
 *   7 / 8 eye R / L: centre.xy, width, openness (height / width)
 *   9 / 10 eye R / L directions: outward.xy (inner → outer corner), lid normal.xy (away from the eye, up the face)
 *   11 mouth: centre.xy, width, openness
 *   12..16 upper lid R (9 points, outer → inner; two per texel), 17..21 upper lid L, 22..26 lower lid R, 27..31 lower lid L
 */
import { decodeF32 } from "../payload";
import type { PassFace } from "../types";
import { IRIS_LEFT, IRIS_RIGHT } from "./geom";
import * as R from "./regions";

export const MAX_FACES = 6;
export const FEAT_W = 32;
export const F = {
  CENTRE: 0, BOX: 1, BASIS: 2, POSE: 3, LIGHT: 4, IRIS_R: 5, IRIS_L: 6, EYE_R: 7, EYE_L: 8, DIR_R: 9, DIR_L: 10, MOUTH: 11,
  LID_UP_R: 12, LID_UP_L: 17, LID_LO_R: 22, LID_LO_L: 27,
} as const;

type V2 = [number, number];

/** The light's direction on a face (unit, iso, y down): from the upper left, swung a little by the head's yaw. */
export function lightDir(yawDeg: number): V2 {
  const x = -0.45 - 0.008 * Math.max(-45, Math.min(45, yawDeg)), y = -0.75;
  const l = Math.hypot(x, y);
  return [x / l, y / l];
}

/** The measurements of one face; `out` is FEAT_W × 4 floats. */
export function faceFeatures(face: PassFace, aspect: number, out: Float32Array): void {
  const pts = decodeF32(face.pts);
  const P = (i: number): V2 => [(pts[i * 2] as number) * aspect, pts[i * 2 + 1] as number];
  const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const mid = (a: V2, b: V2): V2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const put = (t: number, a: number, b: number, c: number, d: number) => {
    out[t * 4] = a;
    out[t * 4 + 1] = b;
    out[t * 4 + 2] = c;
    out[t * 4 + 3] = d;
  };
  const top = P(R.LM.forehead), chin = P(R.LM.chin);
  const H = dist(top, chin) || 1e-3;
  const up: V2 = [(top[0] - chin[0]) / H, (top[1] - chin[1]) / H];
  const right: V2 = [-up[1], up[0]];
  const c = mid(mid(top, chin), mid(P(R.LM.faceRight), P(R.LM.faceLeft)));
  const hasIris = pts.length >= (IRIS_LEFT + 1) * 2;
  const centre = (ids: readonly number[]): V2 => {
    let x = 0, y = 0;
    for (const i of ids) {
      const p = P(i);
      x += p[0];
      y += p[1];
    }
    return [x / ids.length, y / ids.length];
  };
  const eyeRc = centre([33, 133, 159, 145]), eyeLc = centre([263, 362, 386, 374]);
  const eyeRw = dist(P(33), P(133)) || 1e-3, eyeLw = dist(P(263), P(362)) || 1e-3;
  const ipd = hasIris ? dist(P(IRIS_RIGHT), P(IRIS_LEFT)) : dist(eyeRc, eyeLc);
  put(F.CENTRE, c[0], c[1], H, ipd);
  const [bx, by, bw, bh] = face.box;
  put(F.BOX, bx * aspect, by, (bx + bw) * aspect, by + bh);
  put(F.BASIS, up[0], up[1], right[0], right[1]);
  const d2r = Math.PI / 180;
  put(F.POSE, face.yaw * d2r, face.pitch * d2r, face.roll * d2r, 1);
  const l = lightDir(face.yaw);
  put(F.LIGHT, l[0], l[1], dist(P(R.LM.faceRight), P(R.LM.faceLeft)), 0);
  const iris = (base: number, ids: readonly number[], fallback: V2, w: number): [number, number, number] => {
    if (!hasIris) return [fallback[0], fallback[1], w * 0.2];
    const ctr = P(base);
    let r = 0;
    for (let k = 1; k < ids.length; k++) r += dist(ctr, P(ids[k] as number));
    return [ctr[0], ctr[1], r / (ids.length - 1)];
  };
  const ir = iris(IRIS_RIGHT, R.IRIS_RIGHT_POINTS, eyeRc, eyeRw), il = iris(IRIS_LEFT, R.IRIS_LEFT_POINTS, eyeLc, eyeLw);
  put(F.IRIS_R, ir[0], ir[1], ir[2], 0);
  put(F.IRIS_L, il[0], il[1], il[2], 0);
  put(F.EYE_R, eyeRc[0], eyeRc[1], eyeRw, dist(P(159), P(145)) / eyeRw);
  put(F.EYE_L, eyeLc[0], eyeLc[1], eyeLw, dist(P(386), P(374)) / eyeLw);
  const dirs = (outer: V2, inner: V2): [number, number, number, number] => {
    const dx = outer[0] - inner[0], dy = outer[1] - inner[1];
    const l2 = Math.hypot(dx, dy) || 1;
    let nx = -dy / l2, ny = dx / l2;
    if (nx * up[0] + ny * up[1] < 0) {
      nx = -nx;
      ny = -ny;
    }
    return [dx / l2, dy / l2, nx, ny];
  };
  put(F.DIR_R, ...dirs(P(33), P(133)));
  put(F.DIR_L, ...dirs(P(263), P(362)));
  const mc = mid(P(61), P(291));
  const mw = dist(P(61), P(291)) || 1e-3;
  put(F.MOUTH, mc[0], mc[1], mw, dist(P(13), P(14)) / mw);
  const polyline = (base: number, ids: readonly number[]) => {
    for (let k = 0; k < 5; k++) {
      const a = P(ids[k * 2] as number);
      const b = k * 2 + 1 < ids.length ? P(ids[k * 2 + 1] as number) : a;
      put(base + k, a[0], a[1], b[0], b[1]);
    }
  };
  polyline(F.LID_UP_R, R.LID_UPPER_RIGHT);
  polyline(F.LID_UP_L, R.LID_UPPER_LEFT);
  polyline(F.LID_LO_R, R.LID_LOWER_RIGHT);
  polyline(F.LID_LO_L, R.LID_LOWER_LEFT);
}

/** The features of all faces (≤ 6) as FEAT_W × MAX_FACES texels (RGBA32F rows per face). */
export function buildFeatures(faces: readonly PassFace[], aspect: number): Float32Array {
  const out = new Float32Array(FEAT_W * 4 * MAX_FACES);
  faces.slice(0, MAX_FACES).forEach((f, i) => faceFeatures(f, aspect, out.subarray(i * FEAT_W * 4, (i + 1) * FEAT_W * 4)));
  return out;
}

/** The skin sample vertices of the stats pass: forehead, cheeks, cheekbones and chin (canonical), thinned to ≤ 64. */
export const SKIN_SAMPLES: readonly number[] = (() => {
  const set = new Set<number>([...R.FOREHEAD, ...R.CHEEK_APPLE_RIGHT, ...R.CHEEK_APPLE_LEFT, ...R.CHEEKBONE_RIGHT, ...R.CHEEKBONE_LEFT, ...R.CHIN]);
  // Never the oval itself (hairline, ears, jaw line) or the very side of the face: those may be hair or background.
  const oval = new Set<number>([...R.FACE_OVAL, ...R.BROW_RIGHT, ...R.BROW_LEFT, ...R.EYE_RIGHT, ...R.EYE_LEFT, ...R.LIPS_OUTER]);
  const all = [...set].filter((v) => !oval.has(v) && Math.abs(R.canonicalOf(v)[0]) < 6.2).sort((a, b) => a - b);
  const step = Math.max(1, Math.ceil(all.length / 64));
  return all.filter((_, i) => i % step === 0);
})();
