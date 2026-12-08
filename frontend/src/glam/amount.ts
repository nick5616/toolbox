/**
 * applyAmount (SPEC §3.2). Every strength is multiplied by the Amount and clamped to its range; sizes, speeds,
 * colours, anchors and counts don't change. At 0 every strength is 0 and the frame is gone.
 */
import { SHAPE_FIELDS, type FxItem, type GlamLook } from "./types";

export const MAX_AMOUNT = 1.5;

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** x × a within the range; never -0. */
const scale = (x: number, a: number, lo: number, hi: number) => clamp(x * a, lo, hi) + 0;
const s01 = (x: number, a: number) => scale(x, a, 0, 1);

function fxAt(f: FxItem, a: number): FxItem {
  return { ...f, amount: s01(f.amount, a) };
}

/** The look with every strength × `amount` (0..1.5), clamped to its range; 0 is an exact identity (no frame). */
export function applyAmount(look: GlamLook, amount: number): GlamLook {
  const a = Number.isFinite(amount) ? clamp(amount, 0, MAX_AMOUNT) : 1;
  const out = structuredClone(look);
  if (out.skin) {
    out.skin.smooth = s01(out.skin.smooth, a);
    out.skin.even = s01(out.skin.even, a);
    out.skin.glow = s01(out.skin.glow, a);
  }
  if (out.shape) {
    for (const k of SHAPE_FIELDS) {
      const v = out.shape[k];
      if (v !== undefined) out.shape[k] = scale(v, a, -1, 1);
    }
    if (out.shape.wobble !== undefined) out.shape.wobble = s01(out.shape.wobble, a);
  }
  const m = out.makeup;
  if (m) {
    if (m.lips) m.lips.amount = s01(m.lips.amount, a);
    if (m.blush) m.blush.amount = s01(m.blush.amount, a);
    if (m.shadow) m.shadow.amount = s01(m.shadow.amount, a);
    if (m.liner) m.liner.amount = s01(m.liner.amount, a);
    if (m.lashes) m.lashes.amount = s01(m.lashes.amount, a);
    if (m.brows) {
      m.brows.fill = s01(m.brows.fill, a);
      m.brows.lift = scale(m.brows.lift, a, -1, 1);
    }
    if (m.contour) m.contour.amount = s01(m.contour.amount, a);
    if (m.highlight) m.highlight.amount = s01(m.highlight.amount, a);
  }
  if (out.eyes) {
    if (out.eyes.iris) out.eyes.iris.amount = s01(out.eyes.iris.amount, a);
    out.eyes.sparkle = s01(out.eyes.sparkle, a);
    out.eyes.brighten = scale(out.eyes.brighten, a, 0, 0.5);
  }
  if (out.hair) out.hair.amount = s01(out.hair.amount, a);
  if (out.paint) for (const p of out.paint) p.opacity = s01(p.opacity, a);
  if (out.color) out.color.wild = s01(out.color.wild, a);
  if (out.fx) out.fx = out.fx.map((f) => fxAt(f, a));
  if (out.reactions) out.reactions = out.reactions.map((r) => (r.fx ? { ...r, fx: fxAt(r.fx, a) } : r));
  if (a === 0) delete out.frame;
  return out;
}
