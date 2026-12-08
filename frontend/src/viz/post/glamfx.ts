/** Glam sparkles (Phase 25 Glam, SPEC §5.4). Wave 0 stub: an identity pass with the shared glam params. */
import { GLAM_PARAMS, identityPass } from "./glamparams";
import { registerPost } from "./registry";

registerPost({
  type: "glamfx",
  label: "Glam sparkles",
  kind: "pass",
  params: GLAM_PARAMS,
  create: (ctx) => identityPass(ctx),
});
