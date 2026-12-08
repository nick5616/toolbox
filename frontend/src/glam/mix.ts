/** mixLook (SPEC §3.4). FROZEN signature since Wave 0; W4 implements it. */
import type { CollectionId, GlamLook } from "./types";

export interface MixOptions {
  /** Built-in collections to take parts from (default: all). */
  collections?: readonly CollectionId[];
  /** 0..1: more slots and wilder parts. */
  wildness: number;
}

/** A look built from the built-ins' own layers; the same seed and options give the same look. */
export function mixLook(seed: number, _opts: MixOptions): GlamLook {
  return { v: 1, id: `mix-${(seed >>> 0).toString(36)}`, name: "Mix", collection: "mine", blurb: "", tags: [] };
}
