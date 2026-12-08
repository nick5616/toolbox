/**
 * Synthetic faces for tests (and GlamLab's mannequin): the canonical mesh posed by a known yaw / pitch / roll and
 * projected (orthographic) into 0..1 coordinates of a photo. Pure; no DOM.
 */
import { encodeF32 } from "../payload";
import type { Face, PassFace } from "../types";
import { interEye, pointsBox, poseAngles } from "./geom";
import { CANONICAL_POSITIONS, LANDMARKS, MESH_VERTICES } from "./mesh";

export interface SyntheticFaceOpts {
  /** Photo aspect (w / h). Default 1. */
  aspect?: number;
  /** Face centre in 0..1 of the photo (y down). Default 0.5, 0.5. */
  cx?: number;
  cy?: number;
  /** Face HEIGHT (chin to forehead top) as a fraction of the photo's height. Default 0.4. */
  height?: number;
  /** Degrees. */
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** The face number for the PassFace. Default 0. */
  n?: number;
}

export interface SyntheticFace {
  /** 478 × 3 (x, y in 0..1, y down; z in cm of the model, for completeness). */
  pts3: Float32Array;
  /** 478 × 2 */
  pts: Float32Array;
  face: Face;
  pass: PassFace;
  aspect: number;
}

/** Iris radius in canonical cm. */
const IRIS_R = 0.58;

/** The 478 canonical points (468 mesh + 2 × (centre + 4 ring) irises), x, y, z in cm. */
export function canonicalPoints478(): Float32Array {
  const out = new Float32Array(LANDMARKS * 3);
  for (let i = 0; i < MESH_VERTICES * 3; i++) out[i] = CANONICAL_POSITIONS[i] as number;
  const centre = (ids: number[]): [number, number, number] => {
    let x = 0, y = 0, z = 0;
    for (const i of ids) {
      x += CANONICAL_POSITIONS[i * 3] as number;
      y += CANONICAL_POSITIONS[i * 3 + 1] as number;
      z += CANONICAL_POSITIONS[i * 3 + 2] as number;
    }
    return [x / ids.length, y / ids.length, z / ids.length];
  };
  const eyes: Array<[number, number[]]> = [
    [468, [33, 133, 159, 145]],
    [473, [263, 362, 386, 374]],
  ];
  for (const [base, ids] of eyes) {
    const [cx, cy, cz] = centre(ids);
    const ring: Array<[number, number]> = [[IRIS_R, 0], [0, IRIS_R], [-IRIS_R, 0], [0, -IRIS_R]];
    out.set([cx, cy, cz + 0.2], base * 3);
    ring.forEach(([dx, dy], k) => out.set([cx + dx, cy + dy, cz + 0.2], (base + 1 + k) * 3));
  }
  return out;
}

/** A column-major 4 × 4 pose matrix (rotation only) whose poseAngles are (yaw, pitch, roll) degrees. */
export function poseMatrix(yaw: number, pitch: number, roll: number): number[] {
  const d = Math.PI / 180;
  const a = pitch * d, b = yaw * d, g = -roll * d;
  const [sa, ca, sb, cb, sg, cg] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(g), Math.cos(g)];
  // R = Rz(g) · Ry(b) · Rx(a), rows r[row][col]
  const r = [
    [cg * cb, cg * sb * sa - sg * ca, cg * sb * ca + sg * sa],
    [sg * cb, sg * sb * sa + cg * ca, sg * sb * ca - cg * sa],
    [-sb, cb * sa, cb * ca],
  ];
  const m = new Array<number>(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) m[col * 4 + row] = (r[row] as number[])[col] as number;
  m[15] = 1;
  return m;
}

export function syntheticFace(opts: SyntheticFaceOpts = {}): SyntheticFace {
  const aspect = opts.aspect ?? 1;
  const cx = opts.cx ?? 0.5, cy = opts.cy ?? 0.5;
  const height = opts.height ?? 0.4;
  const yaw = opts.yaw ?? 0, pitch = opts.pitch ?? 0, roll = opts.roll ?? 0;
  const pose = poseMatrix(yaw, pitch, roll);
  const src = canonicalPoints478();
  // canonical face height: 152 (chin) to 10 (forehead top) = 17.66 cm
  const k = height / 17.66;
  const pts3 = new Float32Array(LANDMARKS * 3);
  const pts = new Float32Array(LANDMARKS * 2);
  const r = (row: number, col: number) => pose[col * 4 + row] as number;
  for (let i = 0; i < LANDMARKS; i++) {
    const x = src[i * 3] as number, y = src[i * 3 + 1] as number, z = src[i * 3 + 2] as number;
    const X = r(0, 0) * x + r(0, 1) * y + r(0, 2) * z;
    const Y = r(1, 0) * x + r(1, 1) * y + r(1, 2) * z;
    const Z = r(2, 0) * x + r(2, 1) * y + r(2, 2) * z;
    // Project (orthographic) with the face's vertical middle (y = −0.57 cm) at the centre: iso x = cx·aspect + k·X.
    const px = (cx * aspect + k * X) / aspect;
    const py = cy - k * (Y + 0.57);
    pts3[i * 3] = px;
    pts3[i * 3 + 1] = py;
    pts3[i * 3 + 2] = Z * k;
    pts[i * 2] = px;
    pts[i * 2 + 1] = py;
  }
  const ang = poseAngles(pose);
  const box = pointsBox(pts, 2);
  const face: Face = {
    box,
    score: 1,
    pts: pts3,
    shapes: new Float32Array(52),
    pose: Float32Array.from(pose),
    moods: {},
  };
  const pass: PassFace = {
    n: opts.n ?? 0,
    pts: encodeF32(pts),
    pose,
    box,
    yaw: ang.yaw,
    pitch: ang.pitch,
    roll: ang.roll,
    ipd: interEye(pts, 2, aspect),
  };
  return { pts3, pts, face, pass, aspect };
}
