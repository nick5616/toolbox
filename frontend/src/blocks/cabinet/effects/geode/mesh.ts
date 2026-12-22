/**
 * A hopper crystal, half-size 1: six faces, each a stepped pit like grown
 * bismuth. Vertex: position 3, normal 3, info 3 (step, across the strip 0..1,
 * riser 0/1).
 */
export const STRIDE = 9;

export function hopper(steps: number): Float32Array {
  const out: number[] = [];
  const st = 0.92 / (steps + 0.55);
  const half = (k: number) => 1 - k * st;
  const depth = (k: number) => 1 - k * st * 0.93;
  // each face: its normal and two tangents
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  for (const [n, u, v] of faces) {
    for (let side = 0; side < 4; side++) {
      // the side's inward direction `d` and its along direction `t`, in (u,v)
      const d = [
        [0, 1],
        [-1, 0],
        [0, -1],
        [1, 0],
      ][side]!;
      const t = [-d[1]!, d[0]!];
      const at = (r: number, s: number, h: number) => [0, 1, 2].map((i) => n[i]! * h + u[i]! * (-d[0]! * r + t[0]! * s) + v[i]! * (-d[1]! * r + t[1]! * s));
      const inward = [0, 1, 2].map((i) => u[i]! * d[0]! + v[i]! * d[1]!);
      const tri = (pts: number[][], nrm: number[], info: number[][]) => {
        for (const k of [0, 1, 2, 0, 2, 3]) out.push(...pts[k]!, ...nrm, ...info[k]!);
      };
      for (let k = 0; k <= steps; k++) {
        const a = half(k);
        const h = depth(k);
        const b = k === steps ? 0 : half(k + 1);
        // the tread
        tri(
          [at(a, -a, h), at(a, a, h), at(b, b, h), at(b, -b, h)],
          n,
          [
            [k, 0, 0],
            [k, 0, 0],
            [k, 1, 0],
            [k, 1, 0],
          ],
        );
        if (k < steps) {
          const h2 = depth(k + 1);
          tri(
            [at(b, -b, h), at(b, b, h), at(b, b, h2), at(b, -b, h2)],
            inward,
            [
              [k, 0, 1],
              [k, 0, 1],
              [k, 1, 1],
              [k, 1, 1],
            ],
          );
        }
      }
    }
  }
  return new Float32Array(out);
}
