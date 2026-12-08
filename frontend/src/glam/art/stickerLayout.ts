/**
 * Where a sticker lands on a face (pure; the glamstickers pass and the tests share it): the anchor from
 * glam/face/anchors.ts, the sticker's scale in face widths, its offset in face units (1 = inter-eye distance), the
 * head's roll and a perspective squash from yaw and pitch. `motion` is a function of the motion phase `s` (seconds of
 * `f.integral("rate")`), and every motion is exactly zero at s = 0, so a saved photo shows the still pose.
 */
import { anchorPoints, faceGeometry, headRoll, pairCentre, squash, type AnchorPoint, type FaceGeo } from "../face/anchors";
import { PAIRED_ANCHORS, type PassFace, type StickerItem } from "../types";
import { isPairArt, stickerArt } from "./stickers";

/** One sprite to draw: centre in 0..1 photo coordinates (y down), half sizes as fractions of the photo's WIDTH. */
export interface Sprite {
  cx: number;
  cy: number;
  /** Half width / height of the art's square (before the atlas padding factor). */
  halfW: number;
  halfH: number;
  /** Radians, clockwise on screen. */
  rot: number;
  mirror: boolean;
  alpha: number;
}

const TAU = Math.PI * 2;

/** Sprites for one sticker on one face (two for a mirrored pair, none when the art or the anchor is missing). */
export function layoutStickerGeo(item: StickerItem, geo: FaceGeo, s: number): Sprite[] {
  const art = stickerArt(item.art);
  if (!art) return [];
  let pts: AnchorPoint[] = anchorPoints(item.anchor, geo);
  if (PAIRED_ANCHORS.has(item.anchor) && isPairArt(art.id)) pts = [pairCentre(pts)];
  const side = geo.faceWidth * item.scale; // photo-width fraction
  const sideIso = side * geo.aspect;
  const ipdIso = geo.ipd * geo.aspect;
  const [ox, oy] = item.offset ?? [0, 0];
  const sq = squash(geo.yaw, geo.pitch);
  let rotExtra = 0, bob = 0, sway = 0, pulse = 1;
  switch (item.motion) {
    case "bob": bob = 0.06 * Math.sin(TAU * 0.7 * s); break;
    case "wiggle": rotExtra = 0.14 * Math.sin(TAU * 1.1 * s); break;
    case "spin": rotExtra = 1.6 * s; break;
    case "pulse": pulse = 1 + 0.07 * Math.sin(TAU * 1.3 * s); break;
    case "float": bob = 0.08 * Math.sin(TAU * 0.35 * s); sway = 0.03 * (Math.sin(TAU * 0.5 * s + 1) - Math.sin(1)); break;
    default: break;
  }
  const rot = headRoll(geo) + rotExtra;
  const out: Sprite[] = [];
  for (const p of pts) {
    if (p.vis < 0.02) continue;
    // Isotropic position of the anchor, then the offsets along the head's right/up (up is y−).
    let x = p.x * geo.aspect, y = p.y;
    x += geo.right[0] * ipdIso * ox * (p.mirror ? -1 : 1) - geo.up[0] * ipdIso * oy;
    y += geo.right[1] * ipdIso * ox * (p.mirror ? -1 : 1) - geo.up[1] * ipdIso * oy;
    // The art's (0.5, anchorY) sits on the anchor: the square's centre is (0.5 − anchorY) sides below it.
    const down = (0.5 - art.anchorY) * sideIso;
    x += -geo.up[0] * down + geo.up[0] * bob * sideIso + geo.right[0] * sway * sideIso;
    y += -geo.up[1] * down + geo.up[1] * bob * sideIso + geo.right[1] * sway * sideIso;
    out.push({
      cx: x / geo.aspect,
      cy: y,
      halfW: (side / 2) * sq.sx * pulse,
      halfH: (side / 2) * sq.sy * pulse,
      rot,
      mirror: p.mirror,
      alpha: p.vis,
    });
  }
  return out;
}

/** Sprites for one sticker item on a pass face. */
export function layoutSticker(item: StickerItem, face: PassFace, aspect: number, s: number): Sprite[] {
  return layoutStickerGeo(item, faceGeometry(face, aspect), s);
}
