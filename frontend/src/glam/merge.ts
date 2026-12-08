/** stackLooks (SPEC §3.3). FROZEN signature since Wave 0; W4 implements it. */
import type { GlamLook } from "./types";

export interface Stacked {
  look: GlamLook;
  /** Which lists dropped their oldest items to fit the caps ("stickers", "fx", …). */
  trimmed: string[];
}

/** 1–4 looks, later on top → one effective look (named after the stack). */
export function stackLooks(looks: readonly GlamLook[]): Stacked {
  const last = looks[looks.length - 1];
  if (!last) throw new Error("Nothing to stack");
  return { look: last, trimmed: [] };
}
