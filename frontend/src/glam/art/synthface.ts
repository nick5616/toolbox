/**
 * Synthetic posed faces for tests and labs: the canonical mesh rotated by a known yaw, pitch and roll, scaled and
 * placed in a photo of a given aspect, with the two iris centres added (478 points). Not used by the app.
 */
import { CANONICAL_POSITIONS } from "../face/mesh";
import { interEye, pointsBox } from "../face/geom";
import { encodeF32 } from "../payload";
import type { PassFace } from "../types";

export interface SynthPose {
  /** Face centre in 0..1 of the photo (y down). */
  cx?: number;
  cy?: number;
  /** Face width as a fraction of the photo's width. */
  width?: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  aspect?: number;
}

/** 478 × 2 points (x, y in 0..1, y down). Yaw > 0 turns the face towards image right; roll > 0 tilts it clockwise; pitch has the sign `poseAngles` reads from a rotation about x (positive tips the nose down). */
export function synthPoints(p: SynthPose = {}): Float32Array {
  const { cx = 0.5, cy = 0.42, width = 0.34, yaw = 0, pitch = 0, roll = 0, aspect = 0.75 } = p;
  const k = width / 15.3;
  const ry = (yaw * Math.PI) / 180, rx = (pitch * Math.PI) / 180, rz = (roll * Math.PI) / 180;
  const pts = new Float32Array(478 * 2);
  for (let i = 0; i < 468; i++) {
    const x = CANONICAL_POSITIONS[i * 3] as number, y = CANONICAL_POSITIONS[i * 3 + 1] as number, z = CANONICAL_POSITIONS[i * 3 + 2] as number;
    const x1 = x * Math.cos(ry) + z * Math.sin(ry);
    const z1 = -x * Math.sin(ry) + z * Math.cos(ry);
    const y1 = y * Math.cos(rx) - z1 * Math.sin(rx);
    const x2 = x1 * Math.cos(rz) + y1 * Math.sin(rz);
    const y2 = -x1 * Math.sin(rz) + y1 * Math.cos(rz);
    pts[i * 2] = cx + x2 * k;
    pts[i * 2 + 1] = cy - y2 * k * aspect;
  }
  const mid = (a: number, b: number, o: number) => ((pts[a * 2 + o] as number) + (pts[b * 2 + o] as number)) / 2;
  for (const [iris, a, b] of [[468, 33, 133], [473, 263, 362]] as const) {
    for (let o = 0; o < 2; o++) {
      const v = mid(a, b, o);
      pts[iris * 2 + o] = v;
      for (let j = 1; j < 5; j++) pts[(iris + j) * 2 + o] = v;
    }
  }
  return pts;
}

/** A PassFace for the synthetic face (number `n`). */
export function synthFace(p: SynthPose = {}, n = 0): PassFace {
  const { yaw = 0, pitch = 0, roll = 0, aspect = 0.75 } = p;
  const pts = synthPoints(p);
  return {
    n,
    pts: encodeF32(pts),
    pose: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    box: pointsBox(pts, 2),
    yaw,
    pitch,
    roll,
    ipd: interEye(pts, 2, aspect),
  };
}
