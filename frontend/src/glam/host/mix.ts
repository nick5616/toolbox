/**
 * The RenderHost's "glam-mix" answer (SPEC §9): a mixed look for a pipeline step, from glam/mix.ts mixLook.
 */
import { mixLook } from "../mix";
import { COLLECTIONS, type CollectionId, type GlamLook } from "../types";

/** core/viz.GlamMixPlan as the host receives it. */
export interface GlamMixRequest {
  seed: number;
  collections: string[];
  wildness: number;
}

export function answerGlamMix(req: GlamMixRequest): GlamLook {
  const known = new Set<string>(COLLECTIONS);
  const collections = (req.collections ?? []).filter((c): c is CollectionId => known.has(c));
  const wildness = Number.isFinite(req.wildness) ? req.wildness : 0.5;
  return mixLook(req.seed >>> 0, collections.length ? { collections, wildness } : { wildness });
}
