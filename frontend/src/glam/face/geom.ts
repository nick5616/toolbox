/**
 * Small face geometry every part of Glam shares (Wave 0, implemented): head angles from the pose matrix, the face
 * unit (inter-eye distance) and the points' box. Points are x, y in 0..1 of the photo, y down.
 */

/** Iris centres in the 478-point layout: 468 = the person's right eye (image left), 473 = their left. */
export const IRIS_RIGHT = 468;
export const IRIS_LEFT = 473;
/** Outer eye corners (fallback when the irises are missing). */
export const EYE_OUTER_RIGHT = 33;
export const EYE_OUTER_LEFT = 263;

/**
 * Yaw, pitch and roll in degrees from MediaPipe's facial transformation matrix (column-major 4 × 4, the canonical
 * face's frame: x to the person's left as seen in the image, y up, z towards the camera). Yaw > 0: the face turns
 * towards image right; pitch > 0: the chin goes up; roll > 0: the head tilts clockwise in the image.
 */
export function poseAngles(m: ArrayLike<number>): { yaw: number; pitch: number; roll: number } {
  // Rotation part (column-major): r[row][col] = m[col * 4 + row].
  const r = (row: number, col: number) => (m[col * 4 + row] as number) ?? 0;
  // Normalise columns (the matrix may carry scale).
  const sx = Math.hypot(r(0, 0), r(1, 0), r(2, 0)) || 1;
  const sy = Math.hypot(r(0, 1), r(1, 1), r(2, 1)) || 1;
  const sz = Math.hypot(r(0, 2), r(1, 2), r(2, 2)) || 1;
  const r20 = r(2, 0) / sx, r21 = r(2, 1) / sy, r22 = r(2, 2) / sz, r10 = r(1, 0) / sx, r00 = r(0, 0) / sx;
  const deg = 180 / Math.PI;
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r20))) * deg;
  const pitch = Math.atan2(r21, r22) * deg;
  const roll = -Math.atan2(r10, r00) * deg;
  return { yaw, pitch, roll };
}

/** The inter-eye distance as a fraction of the photo's width (`aspect` = w / h); points are stride 2 or 3. */
export function interEye(pts: ArrayLike<number>, stride: 2 | 3, aspect: number): number {
  const n = pts.length / stride;
  const [a, b] = n > IRIS_LEFT ? [IRIS_RIGHT, IRIS_LEFT] : [EYE_OUTER_RIGHT, EYE_OUTER_LEFT];
  const dx = ((pts[a * stride] as number) - (pts[b * stride] as number)) * aspect;
  const dy = (pts[a * stride + 1] as number) - (pts[b * stride + 1] as number);
  return Math.hypot(dx, dy) / aspect;
}

/** The points' box (x, y, w, h in 0..1); stride 2 or 3. */
export function pointsBox(pts: ArrayLike<number>, stride: 2 | 3): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < pts.length; i += stride) {
    const x = pts[i] as number, y = pts[i + 1] as number;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (!Number.isFinite(x0)) return [0, 0, 0, 0];
  return [x0, y0, x1 - x0, y1 - y0];
}

/** x, y pairs (length 2n) from x, y, z triples. */
export function xyOf(pts3: ArrayLike<number>): Float32Array {
  const n = Math.floor(pts3.length / 3);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = pts3[i * 3] as number;
    out[i * 2 + 1] = pts3[i * 3 + 1] as number;
  }
  return out;
}
