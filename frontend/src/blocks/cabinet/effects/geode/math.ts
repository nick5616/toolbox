/** Column-major 4×4 matrices, just enough for one cluster and one lamp. */
export type Mat = Float32Array;

export function mul(a: Mat, b: Mat, out: Mat = new Float32Array(16)): Mat {
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return out;
}

export function perspective(fovy: number, aspect: number, near: number, far: number): Mat {
  const f = 1 / Math.tan(fovy / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function ortho(size: number, near: number, far: number): Mat {
  const m = new Float32Array(16);
  m[0] = 1 / size;
  m[5] = 1 / size;
  m[10] = -2 / (far - near);
  m[14] = -(far + near) / (far - near);
  m[15] = 1;
  return m;
}

export function lookAt(eye: readonly number[], at: readonly number[]): Mat {
  const z = norm([eye[0]! - at[0]!, eye[1]! - at[1]!, eye[2]! - at[2]!]);
  const x = norm([z[2]!, 0, -z[0]!]);
  const y = [z[1]! * x[2]! - z[2]! * x[1]!, z[2]! * x[0]! - z[0]! * x[2]!, z[0]! * x[1]! - z[1]! * x[0]!];
  const m = new Float32Array([x[0]!, y[0]!, z[0]!, 0, x[1]!, y[1]!, z[1]!, 0, x[2]!, y[2]!, z[2]!, 0, 0, 0, 0, 1]);
  for (let r = 0; r < 3; r++) m[12 + r] = -(m[r]! * eye[0]! + m[4 + r]! * eye[1]! + m[8 + r]! * eye[2]!);
  return m;
}

export function norm(v: number[]): number[] {
  const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / l, v[1]! / l, v[2]! / l];
}

/** Rotation from Euler angles (X then Y then Z), scaled and placed. */
export function place(rx: number, ry: number, rz: number, s: number, x: number, y: number, z: number, out: Mat): Mat {
  const ca = Math.cos(rx);
  const sa = Math.sin(rx);
  const cb = Math.cos(ry);
  const sb = Math.sin(ry);
  const cc = Math.cos(rz);
  const sc = Math.sin(rz);
  out[0] = cb * cc * s;
  out[1] = (ca * sc + sa * sb * cc) * s;
  out[2] = (sa * sc - ca * sb * cc) * s;
  out[4] = -cb * sc * s;
  out[5] = (ca * cc - sa * sb * sc) * s;
  out[6] = (sa * cc + ca * sb * sc) * s;
  out[8] = sb * s;
  out[9] = -sa * cb * s;
  out[10] = ca * cb * s;
  out[3] = out[7] = out[11] = 0;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  out[15] = 1;
  return out;
}
