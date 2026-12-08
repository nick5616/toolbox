/**
 * Named landmark sets of the 478-point face (Phase 25 SPEC §5.3). "right" / "left" are the PERSON's sides, like
 * geom.ts (IRIS_RIGHT = 468): the right eye is on the image's left, and its points have negative x in the canonical
 * model. Loops are closed polygons in order; "line" sets run from the outer to the inner end.
 *
 * The outlines are the standard MediaPipe Face Mesh lists; the rounder regions (cheeks, temples, forehead, jaw, chin)
 * are the canonical vertices near an anchor vertex, so they follow the model rather than a memorised list.
 * regions.test.ts checks every set against the canonical mesh.
 */
import { CANONICAL_POSITIONS, CANONICAL_UVS, MESH_VERTICES } from "./mesh";

export const FACE_OVAL: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
  148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export const LIPS_OUTER: readonly number[] = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
export const LIPS_INNER: readonly number[] = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
export const LIP_CORNERS = { right: 61, left: 291 } as const;
export const LIP_TOP_CENTRE = 0;
export const LIP_BOTTOM_CENTRE = 17;

/** The eye openings (closed loops), person's right then left. */
export const EYE_RIGHT: readonly number[] = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const EYE_LEFT: readonly number[] = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
/** Eyelids as lines, outer corner → inner corner. */
export const LID_UPPER_RIGHT: readonly number[] = [33, 246, 161, 160, 159, 158, 157, 173, 133];
export const LID_LOWER_RIGHT: readonly number[] = [33, 7, 163, 144, 145, 153, 154, 155, 133];
export const LID_UPPER_LEFT: readonly number[] = [263, 466, 388, 387, 386, 385, 384, 398, 362];
export const LID_LOWER_LEFT: readonly number[] = [263, 249, 390, 373, 374, 380, 381, 382, 362];
export const EYE_CORNERS = { rightOuter: 33, rightInner: 133, leftOuter: 263, leftInner: 362 } as const;

/** The irises: centre then four ring points (5 each). */
export const IRIS_RIGHT_POINTS: readonly number[] = [468, 469, 470, 471, 472];
export const IRIS_LEFT_POINTS: readonly number[] = [473, 474, 475, 476, 477];

/** Brows as lines, outer end → inner end. */
export const BROW_UPPER_RIGHT: readonly number[] = [70, 63, 105, 66, 107];
export const BROW_LOWER_RIGHT: readonly number[] = [46, 53, 52, 65, 55];
export const BROW_UPPER_LEFT: readonly number[] = [300, 293, 334, 296, 336];
export const BROW_LOWER_LEFT: readonly number[] = [276, 283, 282, 295, 285];
/** Brows as closed loops (upper outer → inner, then lower inner → outer). */
export const BROW_RIGHT: readonly number[] = [...BROW_UPPER_RIGHT, ...[...BROW_LOWER_RIGHT].reverse()];
export const BROW_LEFT: readonly number[] = [...BROW_UPPER_LEFT, ...[...BROW_LOWER_LEFT].reverse()];

export const NOSE_BRIDGE: readonly number[] = [168, 6, 197, 195, 5];
export const NOSE_TIP: readonly number[] = [4, 1];
/** The nostrils' lower edge (the wings and the base), right then left. */
export const NOSE_WINGS_RIGHT: readonly number[] = [129, 98, 97, 64, 48];
export const NOSE_WINGS_LEFT: readonly number[] = [358, 327, 326, 294, 278];

/** The vertices within `radius` cm (canonical 3-D distance) of vertex `anchor`. */
export function near(anchor: number, radius: number): number[] {
  const P = CANONICAL_POSITIONS;
  const ax = P[anchor * 3] as number, ay = P[anchor * 3 + 1] as number, az = P[anchor * 3 + 2] as number;
  const out: number[] = [];
  for (let i = 0; i < MESH_VERTICES; i++) {
    if (Math.hypot((P[i * 3] as number) - ax, (P[i * 3 + 1] as number) - ay, (P[i * 3 + 2] as number) - az) <= radius) out.push(i);
  }
  return out;
}

/** The apple of the cheek (the round part under the eye, over the smile line). */
export const CHEEK_APPLE_RIGHT: readonly number[] = near(50, 1.9);
export const CHEEK_APPLE_LEFT: readonly number[] = near(280, 1.9);
/** The cheekbone (high point, outside and below the eye). */
export const CHEEKBONE_RIGHT: readonly number[] = near(116, 1.7);
export const CHEEKBONE_LEFT: readonly number[] = near(345, 1.7);
/** The temples (between the brow tail and the ear). */
export const TEMPLE_RIGHT: readonly number[] = near(127, 1.8);
export const TEMPLE_LEFT: readonly number[] = near(356, 1.8);
export const FOREHEAD: readonly number[] = near(151, 2.2);
export const CHIN: readonly number[] = near(152, 2.2);
/** The jaw's corners and the line towards the chin, right then left. */
export const JAW_RIGHT: readonly number[] = [58, 172, 136, 150, 149, 176, 148];
export const JAW_LEFT: readonly number[] = [288, 397, 365, 379, 378, 400, 377];

/** Landmarks the shape warp measures (named so the geometry reads). */
export const LM = {
  forehead: 10,
  chin: 152,
  faceRight: 234,
  faceLeft: 454,
  noseTip: 4,
  noseBridgeTop: 168,
  browRight: 105,
  browLeft: 334,
  appleRight: 50,
  appleLeft: 280,
  jawRight: 172,
  jawLeft: 397,
  alarRight: 129,
  alarLeft: 358,
} as const;

/** UV (u right, v up, 0..1) of vertex `i` of the 468-vertex mesh. */
export function uvOf(i: number): [number, number] {
  return [CANONICAL_UVS[i * 2] as number, CANONICAL_UVS[i * 2 + 1] as number];
}

/** The canonical (x, y, z) of vertex `i`. */
export function canonicalOf(i: number): [number, number, number] {
  return [CANONICAL_POSITIONS[i * 3] as number, CANONICAL_POSITIONS[i * 3 + 1] as number, CANONICAL_POSITIONS[i * 3 + 2] as number];
}

/** UV points of a landmark list (for drawing a region in the atlas). */
export function uvPath(indices: readonly number[]): Array<[number, number]> {
  return indices.map((i) => uvOf(i));
}

/** Mean of the points' x, y (stride 2 or 3). */
export function centroid(pts: ArrayLike<number>, stride: 2 | 3, indices: readonly number[]): [number, number] {
  let x = 0, y = 0;
  for (const i of indices) {
    x += pts[i * stride] as number;
    y += pts[i * stride + 1] as number;
  }
  const n = Math.max(1, indices.length);
  return [x / n, y / n];
}

/**
 * Pairs a person's-right set with its person's-left twin by mirroring the canonical positions across x = 0
 * (nearest vertex): used by tests, and by anything that needs "the other side" of a vertex.
 */
export function mirrorVertex(i: number): number {
  const [x, y, z] = canonicalOf(i);
  let best = i, bd = Infinity;
  for (let j = 0; j < MESH_VERTICES; j++) {
    const [a, b, c] = canonicalOf(j);
    const d = (a + x) ** 2 + (b - y) ** 2 + (c - z) ** 2;
    if (d < bd) {
      bd = d;
      best = j;
    }
  }
  return best;
}
