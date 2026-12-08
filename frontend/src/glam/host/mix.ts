/**
 * The RenderHost's "glam-mix" answer (SPEC §9): a mixed look for a pipeline step. Wave 0 stub; W4 implements it
 * with glam/mix.ts mixLook.
 */
import type { GlamLook } from "../types";

/** core/viz.GlamMixPlan as the host receives it. */
export interface GlamMixRequest {
  seed: number;
  collections: string[];
  wildness: number;
}

export function answerGlamMix(_req: GlamMixRequest): GlamLook {
  throw new Error("Mix isn't built yet");
}
