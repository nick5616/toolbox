/** applyAmount (SPEC §3.2). FROZEN signature since Wave 0; W4 implements it. */
import type { GlamLook } from "./types";

/** The look with every strength × `amount` (0..1.5), clamped to its range; 0 is an exact identity (no frame). */
export function applyAmount(look: GlamLook, _amount: number): GlamLook {
  return look;
}
