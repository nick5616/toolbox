/**
 * The look validator (SPEC §3.1), the authority on ranges. FROZEN signature since Wave 0; W4 implements it and runs
 * core/testdata/glam-looks.json. Out-of-range values are errors, never clamped.
 */
import type { GlamLook } from "./types";

export type LookCheck = { ok: true; look: GlamLook } | { ok: false; error: string };

/** Checks a parsed value. */
export function validateLook(v: unknown): LookCheck {
  if (v && typeof v === "object" && (v as GlamLook).v === 1 && typeof (v as GlamLook).id === "string") return { ok: true, look: v as GlamLook };
  return { ok: false, error: "This isn't a Glam look" };
}

/** Checks JSON text (≤ 64 KiB). */
export function parseLook(json: string): LookCheck {
  if (json.length > 64 * 1024) return { ok: false, error: "The look is too big" };
  try {
    return validateLook(JSON.parse(json) as unknown);
  } catch {
    return { ok: false, error: "The look can't be read" };
  }
}
