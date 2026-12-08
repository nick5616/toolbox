import { describe, expect, it } from "vitest";
import { CANONICAL_POSITIONS, MESH_VERTICES } from "./mesh";
import * as R from "./regions";

const pos = (i: number) => R.canonicalOf(i);

function inside(poly: Array<[number, number]>, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i] as [number, number];
    const [xj, yj] = poly[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const poly = (ids: readonly number[]) => ids.map((i) => [pos(i)[0], pos(i)[1]] as [number, number]);
const mean = (ids: readonly number[], k: 0 | 1 | 2) => ids.reduce((s, i) => s + pos(i)[k], 0) / ids.length;

const LOOPS: Record<string, readonly number[]> = {
  FACE_OVAL: R.FACE_OVAL, LIPS_OUTER: R.LIPS_OUTER, LIPS_INNER: R.LIPS_INNER, EYE_RIGHT: R.EYE_RIGHT, EYE_LEFT: R.EYE_LEFT, BROW_RIGHT: R.BROW_RIGHT, BROW_LEFT: R.BROW_LEFT,
};
const LINES: Record<string, readonly number[]> = {
  LID_UPPER_RIGHT: R.LID_UPPER_RIGHT, LID_LOWER_RIGHT: R.LID_LOWER_RIGHT, LID_UPPER_LEFT: R.LID_UPPER_LEFT, LID_LOWER_LEFT: R.LID_LOWER_LEFT,
  BROW_UPPER_RIGHT: R.BROW_UPPER_RIGHT, BROW_LOWER_RIGHT: R.BROW_LOWER_RIGHT, BROW_UPPER_LEFT: R.BROW_UPPER_LEFT, BROW_LOWER_LEFT: R.BROW_LOWER_LEFT,
  NOSE_BRIDGE: R.NOSE_BRIDGE, NOSE_TIP: R.NOSE_TIP, NOSE_WINGS_RIGHT: R.NOSE_WINGS_RIGHT, NOSE_WINGS_LEFT: R.NOSE_WINGS_LEFT, JAW_RIGHT: R.JAW_RIGHT, JAW_LEFT: R.JAW_LEFT,
  CHEEK_APPLE_RIGHT: R.CHEEK_APPLE_RIGHT, CHEEK_APPLE_LEFT: R.CHEEK_APPLE_LEFT, CHEEKBONE_RIGHT: R.CHEEKBONE_RIGHT, CHEEKBONE_LEFT: R.CHEEKBONE_LEFT,
  TEMPLE_RIGHT: R.TEMPLE_RIGHT, TEMPLE_LEFT: R.TEMPLE_LEFT, FOREHEAD: R.FOREHEAD, CHIN: R.CHIN,
};

describe("regions against the canonical mesh", () => {
  it("every index is a mesh vertex, once per set", () => {
    for (const [name, ids] of [...Object.entries(LOOPS), ...Object.entries(LINES)]) {
      expect(ids.length, name).toBeGreaterThan(0);
      expect(new Set(ids).size, `${name} unique`).toBe(ids.length);
      for (const i of ids) expect(i >= 0 && i < MESH_VERTICES, `${name} ${i}`).toBe(true);
    }
    for (const i of [...R.IRIS_RIGHT_POINTS, ...R.IRIS_LEFT_POINTS]) expect(i >= 468 && i < 478).toBe(true);
  });

  it("the face oval encloses every vertex of the mesh", () => {
    const oval = poly(R.FACE_OVAL);
    let outside = 0;
    for (let i = 0; i < MESH_VERTICES; i++) {
      const [x, y] = pos(i);
      if (!inside(oval, x, y) && !R.FACE_OVAL.includes(i)) {
        // Allow vertices a hair outside a straight edge between two oval points.
        let near = Infinity;
        for (let k = 0; k < oval.length; k++) {
          const a = oval[k] as [number, number], b = oval[(k + 1) % oval.length] as [number, number];
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
          near = Math.min(near, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
        }
        if (near > 0.25) outside++;
      }
    }
    expect(outside).toBe(0);
  });

  it("the lips lie around the canonical mouth, between the nose and the chin", () => {
    const cx = mean(R.LIPS_OUTER, 0), cy = mean(R.LIPS_OUTER, 1);
    expect(Math.abs(cx)).toBeLessThan(0.05);
    expect(cy).toBeGreaterThan(pos(152)[1]);
    expect(cy).toBeLessThan(pos(R.NOSE_TIP[0] as number)[1]);
    expect(Math.abs(pos(R.LIP_CORNERS.right)[0] + pos(R.LIP_CORNERS.left)[0])).toBeLessThan(0.01);
    const outer = poly(R.LIPS_OUTER);
    for (const i of R.LIPS_INNER) expect(inside(outer, pos(i)[0], pos(i)[1]), `inner ${i} inside outer`).toBe(true);
    expect(pos(R.LIP_TOP_CENTRE)[1]).toBeGreaterThan(pos(R.LIP_BOTTOM_CENTRE)[1]);
  });

  it("eyes and brows sit on the right sides, eyes under brows, lids ordered", () => {
    expect(mean(R.EYE_RIGHT, 0)).toBeLessThan(-1);
    expect(mean(R.EYE_LEFT, 0)).toBeGreaterThan(1);
    expect(mean(R.BROW_RIGHT, 1)).toBeGreaterThan(mean(R.EYE_RIGHT, 1));
    expect(mean(R.BROW_LEFT, 1)).toBeGreaterThan(mean(R.EYE_LEFT, 1));
    expect(mean(R.LID_UPPER_RIGHT, 1)).toBeGreaterThan(mean(R.LID_LOWER_RIGHT, 1));
    expect(mean(R.LID_UPPER_LEFT, 1)).toBeGreaterThan(mean(R.LID_LOWER_LEFT, 1));
    // outer corner first: further from the midline than the inner corner
    expect(Math.abs(pos(R.LID_UPPER_RIGHT[0] as number)[0])).toBeGreaterThan(Math.abs(pos(R.LID_UPPER_RIGHT[8] as number)[0]));
    expect(Math.abs(pos(R.LID_UPPER_LEFT[0] as number)[0])).toBeGreaterThan(Math.abs(pos(R.LID_UPPER_LEFT[8] as number)[0]));
    for (const i of R.BROW_UPPER_RIGHT) expect(pos(i)[0]).toBeLessThan(0);
    for (const i of R.BROW_UPPER_LEFT) expect(pos(i)[0]).toBeGreaterThan(0);
    const eyeLoop = poly(R.EYE_RIGHT);
    const [ex, ey] = [mean(R.EYE_RIGHT, 0), mean(R.EYE_RIGHT, 1)];
    expect(inside(eyeLoop, ex, ey)).toBe(true);
  });

  it("the nose sits on the midline, wings below the bridge and above the lips", () => {
    expect(Math.abs(mean(R.NOSE_BRIDGE, 0))).toBeLessThan(0.05);
    for (const i of [...R.NOSE_WINGS_RIGHT, ...R.NOSE_WINGS_LEFT]) {
      expect(pos(i)[1]).toBeLessThan(pos(R.NOSE_BRIDGE[0] as number)[1]);
      expect(pos(i)[1]).toBeGreaterThan(pos(R.LIP_TOP_CENTRE)[1]);
    }
  });

  it("right and left sets mirror each other across x = 0", () => {
    const pairs: Array<[string, readonly number[], readonly number[]]> = [
      ["eyes", R.EYE_RIGHT, R.EYE_LEFT],
      ["lids upper", R.LID_UPPER_RIGHT, R.LID_UPPER_LEFT],
      ["lids lower", R.LID_LOWER_RIGHT, R.LID_LOWER_LEFT],
      ["brows", R.BROW_RIGHT, R.BROW_LEFT],
      ["brow upper", R.BROW_UPPER_RIGHT, R.BROW_UPPER_LEFT],
      ["wings", R.NOSE_WINGS_RIGHT, R.NOSE_WINGS_LEFT],
      ["jaw", R.JAW_RIGHT, R.JAW_LEFT],
      ["apple", R.CHEEK_APPLE_RIGHT, R.CHEEK_APPLE_LEFT],
      ["cheekbone", R.CHEEKBONE_RIGHT, R.CHEEKBONE_LEFT],
      ["temple", R.TEMPLE_RIGHT, R.TEMPLE_LEFT],
    ];
    for (const [name, a, b] of pairs) {
      const bs = new Set(b);
      for (const i of a) {
        const m = R.mirrorVertex(i);
        expect(bs.has(m), `${name}: ${i} -> ${m}`).toBe(true);
        expect(Math.abs(pos(i)[0] + pos(m)[0]), `${name} ${i} mirrors within 0.5cm`).toBeLessThan(0.5);
      }
      expect(a.length).toBe(b.length);
    }
    const ovalSet = new Set(R.FACE_OVAL);
    for (const i of R.FACE_OVAL) expect(ovalSet.has(R.mirrorVertex(i)) || Math.abs(pos(i)[0]) < 0.01).toBe(true);
    const lipsSet = new Set(R.LIPS_OUTER);
    for (const i of R.LIPS_OUTER) expect(lipsSet.has(R.mirrorVertex(i))).toBe(true);
  });

  it("cheeks, temples, forehead and chin are where their names say", () => {
    expect(R.CHEEK_APPLE_RIGHT.length).toBeGreaterThan(3);
    for (const i of R.CHEEK_APPLE_RIGHT) expect(pos(i)[0]).toBeLessThan(0);
    for (const i of R.CHEEK_APPLE_LEFT) expect(pos(i)[0]).toBeGreaterThan(0);
    expect(mean(R.CHEEK_APPLE_RIGHT, 1)).toBeLessThan(mean(R.EYE_RIGHT, 1));
    expect(mean(R.CHEEK_APPLE_RIGHT, 1)).toBeGreaterThan(mean(R.LIPS_OUTER, 1));
    expect(mean(R.TEMPLE_RIGHT, 0)).toBeLessThan(-6);
    expect(mean(R.FOREHEAD, 1)).toBeGreaterThan(mean(R.BROW_UPPER_RIGHT, 1));
    expect(mean(R.CHIN, 1)).toBeLessThan(mean(R.LIPS_OUTER, 1));
    expect(Math.abs(mean(R.FOREHEAD, 0))).toBeLessThan(0.05);
    expect(CANONICAL_POSITIONS.length).toBe(MESH_VERTICES * 3);
  });
});
