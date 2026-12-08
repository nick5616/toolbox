import { BLENDSHAPE_NAMES } from "./moods";

const INDEX = new Map<string, number>(BLENDSHAPE_NAMES.map((n, i) => [n, i]));

/** Fills the canonical 52-slot array from a result's categories (any order; unknown names ignored, missing = 0). */
export function orderShapes(categories: ReadonlyArray<{ categoryName: string; score: number }>): Float32Array {
  const out = new Float32Array(BLENDSHAPE_NAMES.length);
  for (const c of categories) {
    const i = INDEX.get(c.categoryName);
    if (i !== undefined) out[i] = c.score;
  }
  return out;
}
