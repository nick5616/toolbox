/**
 * Glam passes (Phase 25, SPEC §5.2), Wave 0: the params every glam pass declares, and the identity stub each
 * pass file starts from. A pass reads its payload with `parsePayload(f.params.layer)` (glam/payload.ts) and
 * draws nothing for "{}". Anything that moves uses `f.integral("rate")` (motion time), never tMs × speed.
 */
import type { ParamSpec } from "../layers/registry";
import { simplePass } from "./pass";
import type { PostContext, PostInstance } from "./registry";

export const GLAM_PARAMS: Record<string, ParamSpec> = {
  // An enum without options is free text (≤ 64 KiB; viz/edit/schema.ts parsePosts).
  layer: { kind: "enum", label: "Layer (compiled)", options: [], default: "{}" },
  amount: { kind: "number", label: "Amount", min: 0, max: 1.5, default: 1 },
  rate: { kind: "number", label: "Motion speed", min: 0, max: 4, default: 1 },
};

/** The identity pass (a pass whose real drawing hasn't landed yet, and the fallback for "{}"). */
export function identityPass(ctx: PostContext): PostInstance {
  return simplePass(ctx, "void main() { o = texture(u_src, uv); }", () => {});
}
