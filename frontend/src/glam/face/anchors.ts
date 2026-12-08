/**
 * Sticker and emitter anchors (SPEC §5.3): named places on and around a head, found from the 478 points and the pose.
 *
 * - Points are 0..1 of the photo, x right, y DOWN. Internally everything is measured in isotropic units of the photo's
 *   HEIGHT (x × aspect, y) so angles and distances are true; results come back as 0..1 photo coordinates.
 * - "left" and "right" mean the picture's left and right (a "left-cheek" is on the left of the image), not the
 *   person's. Paired anchors give the left one first, un-mirrored; the right one has `mirror: true`.
 * - Scale is in face units: 1 = the inter-eye distance. `faceWidth` is the face's width as a fraction of the photo's
 *   width (≈ 2.2 face units), and a sticker's `scale` is in face widths.
 * - `head-top` is the forehead point (between the brows and the hairline) pushed out along the face's up vector by
 *   0.5 face heights, which is a little above the crown of an average head; the ears are the temple
 *   and face-edge points pushed out sideways. A side that turns away (|yaw| > 50°) fades out.
 */
import { facePoints } from "../payload";
import type { Anchor, PassFace } from "../types";
import { EYE_OUTER_LEFT, EYE_OUTER_RIGHT, IRIS_LEFT, IRIS_RIGHT } from "./geom";

/** Landmark indices of the 468-point mesh (MediaPipe's face landmarker; verified against the canonical mesh in tests). */
export const LM = {
  noseTip: 1,
  chin: 152,
  foreheadTop: 10,
  glabella: 9,
  noseBridge: 168,
  /** The person's right eye is on the image's left. */
  eyeOuterImgLeft: EYE_OUTER_RIGHT,
  eyeInnerImgLeft: 133,
  eyeOuterImgRight: EYE_OUTER_LEFT,
  eyeInnerImgRight: 362,
  mouthTop: 13,
  mouthBottom: 14,
  mouthImgLeft: 61,
  mouthImgRight: 291,
  cheekImgLeft: 50,
  cheekImgRight: 280,
  cheek2ImgLeft: 205,
  cheek2ImgRight: 425,
  templeImgLeft: 127,
  templeImgRight: 356,
  edgeImgLeft: 234,
  edgeImgRight: 454,
  browImgLeft: 105,
  browImgRight: 334,
} as const;

/** Faces' width ≈ this many inter-eye distances. */
export const FACE_WIDTH_IPDS = 2.2;

export type V2 = readonly [number, number];

export interface FaceGeo {
  aspect: number;
  /** x, y pairs, 0..1 of the photo. */
  pts: ArrayLike<number>;
  /** Inter-eye distance as a fraction of the photo's width. */
  ipd: number;
  yaw: number;
  pitch: number;
  roll: number;
  /** Isotropic (photo-height) units: unit vectors along the picture-right and the head's up. */
  right: V2;
  up: V2;
  /** Face width and height as fractions of the photo's WIDTH. */
  faceWidth: number;
  faceHeight: number;
  /** The head's forward direction projected on the picture (isotropic, length ≤ 1). */
  fwd: V2;
}

/** One placed anchor: 0..1 photo coordinates (y down), 0..1 visibility, and whether the art is mirrored. */
export interface AnchorPoint {
  x: number;
  y: number;
  vis: number;
  mirror: boolean;
}

const DEG = Math.PI / 180;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Builds the geometry from decoded points (x, y pairs) and the pose numbers. */
export function geoFromPoints(pts: ArrayLike<number>, aspect: number, pose: { ipd: number; yaw: number; pitch: number; roll: number }): FaceGeo {
  const n = Math.floor(pts.length / 2);
  const iso = (i: number): V2 => [(pts[i * 2] as number) * aspect, pts[i * 2 + 1] as number];
  const hasIris = n > IRIS_LEFT;
  const eyeA = hasIris ? iso(IRIS_RIGHT) : iso(EYE_OUTER_RIGHT);
  const eyeB = hasIris ? iso(IRIS_LEFT) : iso(EYE_OUTER_LEFT);
  let rx = eyeB[0] - eyeA[0], ry = eyeB[1] - eyeA[1];
  const rl = Math.hypot(rx, ry) || 1;
  rx /= rl;
  ry /= rl;
  const up: V2 = [ry, -rx];
  const top = iso(LM.foreheadTop), chin = iso(LM.chin);
  const eL = iso(LM.edgeImgLeft), eR = iso(LM.edgeImgRight);
  const faceH = Math.hypot(top[0] - chin[0], top[1] - chin[1]);
  const faceW = Math.hypot(eR[0] - eL[0], eR[1] - eL[1]);
  // Forward direction on the picture, from the points themselves (so it needs no pose-sign convention): where the
  // nose tip sits relative to the midpoint of the two face-edge points, less where it sits on a frontal face
  // (1.8 cm below it, i.e. 0.102 face heights), in units of the nose's depth in front of those points (≈ 0.65 face widths).
  const edgeMid = lerp2(eL, eR, 0.5);
  const refDown = 0.102 * faceH;
  const ref: V2 = [edgeMid[0] - up[0] * refDown, edgeMid[1] - up[1] * refDown];
  const nose = iso(LM.noseTip);
  let fx = (nose[0] - ref[0]) / (0.648 * faceW || 1), fy = (nose[1] - ref[1]) / (0.648 * faceW || 1);
  const fl = Math.hypot(fx, fy);
  if (fl > 1) {
    fx /= fl;
    fy /= fl;
  }
  return {
    aspect,
    pts,
    ipd: pose.ipd,
    yaw: pose.yaw,
    pitch: pose.pitch,
    roll: pose.roll,
    right: [rx, ry],
    up,
    faceWidth: faceW / aspect,
    faceHeight: faceH / aspect,
    fwd: [fx, fy],
  };
}

/** The geometry of a pass face. */
export function faceGeometry(face: PassFace, aspect: number): FaceGeo {
  return geoFromPoints(facePoints(face), aspect, face);
}

/** Roll of a placement in radians (clockwise positive on screen), from the head's right vector. */
export function headRoll(g: FaceGeo): number {
  return Math.atan2(g.right[1], g.right[0]);
}

/** The sprite's perspective squash from yaw and pitch (a head turned away foreshortens). */
export function squash(yaw: number, pitch: number): { sx: number; sy: number } {
  return { sx: Math.max(0.6, Math.cos(yaw * DEG * 0.7)), sy: Math.max(0.78, Math.cos(pitch * DEG * 0.5)) };
}

/** Visibility of the side at image side `s` (−1 left, +1 right): the side turned away fades from 50° to 75°. */
export function sideVisibility(yaw: number, s: -1 | 1): number {
  const away = s > 0 ? yaw : -yaw;
  return 1 - smoothstep(50, 75, away);
}

// ---- points ----

/** Isotropic position of a point (or the mean of several). */
export function isoAt(g: FaceGeo, ...ids: number[]): V2 {
  let x = 0, y = 0;
  for (const i of ids) {
    x += (g.pts[i * 2] as number) * g.aspect;
    y += g.pts[i * 2 + 1] as number;
  }
  return [x / ids.length, y / ids.length];
}

const lerp2 = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const add = (a: V2, b: V2, k = 1): V2 => [a[0] + b[0] * k, a[1] + b[1] * k];

/** Isotropic → 0..1 photo coordinates. */
function out(g: FaceGeo, p: V2, vis = 1, mirror = false): AnchorPoint {
  return { x: p[0] / g.aspect, y: p[1], vis, mirror };
}

/** The face's height in isotropic units. */
export const faceHeightIso = (g: FaceGeo): number => g.faceHeight * g.aspect;
/** The face's width in isotropic units. */
export const faceWidthIso = (g: FaceGeo): number => g.faceWidth * g.aspect;

/** The mouth centre (isotropic). */
export const mouthIso = (g: FaceGeo): V2 => isoAt(g, LM.mouthTop, LM.mouthBottom);
/** The eyes (isotropic), image-left first. */
export function eyesIso(g: FaceGeo): [V2, V2] {
  const hasIris = g.pts.length / 2 > IRIS_LEFT;
  return hasIris ? [isoAt(g, IRIS_RIGHT), isoAt(g, IRIS_LEFT)] : [isoAt(g, LM.eyeOuterImgLeft, LM.eyeInnerImgLeft), isoAt(g, LM.eyeOuterImgRight, LM.eyeInnerImgRight)];
}
/** The cheek apples (isotropic), image-left first. */
export const cheeksIso = (g: FaceGeo): [V2, V2] => [isoAt(g, LM.cheekImgLeft, LM.cheek2ImgLeft), isoAt(g, LM.cheekImgRight, LM.cheek2ImgRight)];
/** The head's centre, including hair (isotropic). */
export const headCentreIso = (g: FaceGeo): V2 => add(lerp2(isoAt(g, LM.foreheadTop), isoAt(g, LM.chin), 0.5), g.up, 0.12 * faceHeightIso(g));

/** The ears (isotropic), image-left first: temple and face edge, pushed out sideways. */
export function earsIso(g: FaceGeo): [V2, V2] {
  const w = faceWidthIso(g);
  const l = add(isoAt(g, LM.templeImgLeft, LM.edgeImgLeft), g.right, -0.07 * w);
  const r = add(isoAt(g, LM.templeImgRight, LM.edgeImgRight), g.right, 0.07 * w);
  return [l, r];
}

/** Where `anchor` is on the face: one point, or two (image-left first) for paired anchors. */
export function anchorPoints(anchor: Anchor, g: FaceGeo): AnchorPoint[] {
  const h = faceHeightIso(g);
  const pair = (a: V2, b: V2): AnchorPoint[] => [out(g, a, sideVisibility(g.yaw, -1), false), out(g, b, sideVisibility(g.yaw, 1), true)];
  switch (anchor) {
    case "head-top":
      return [out(g, add(lerp2(isoAt(g, LM.glabella), isoAt(g, LM.foreheadTop), 0.4), g.up, 0.32 * h))];
    case "forehead":
      return [out(g, lerp2(isoAt(g, LM.glabella), isoAt(g, LM.foreheadTop), 0.4))];
    case "brows":
      return [out(g, isoAt(g, LM.browImgLeft, LM.browImgRight))];
    case "eyes": {
      const [a, b] = eyesIso(g);
      return pair(a, b);
    }
    case "left-eye":
      return [out(g, eyesIso(g)[0])];
    case "right-eye":
      return [out(g, eyesIso(g)[1])];
    case "nose":
      return [out(g, isoAt(g, LM.noseTip))];
    case "cheeks": {
      const [a, b] = cheeksIso(g);
      return pair(a, b);
    }
    case "left-cheek":
      return [out(g, cheeksIso(g)[0])];
    case "right-cheek":
      return [out(g, cheeksIso(g)[1])];
    case "mouth":
      return [out(g, mouthIso(g))];
    case "chin":
      return [out(g, isoAt(g, LM.chin))];
    case "ears": {
      const [a, b] = earsIso(g);
      return pair(a, b);
    }
    case "face":
      return [out(g, lerp2(isoAt(g, LM.foreheadTop), isoAt(g, LM.chin), 0.5))];
    case "around-head":
      return [out(g, headCentreIso(g))];
    case "shoulders":
      return [out(g, add(isoAt(g, LM.chin), g.up, -1.05 * h))];
  }
}

/**
 * The centre of a paired anchor's two points (for art drawn as a whole pair: glasses, whiskers…): one placement at
 * the midpoint, visible as long as either side is.
 */
export function pairCentre(points: readonly AnchorPoint[]): AnchorPoint {
  const a = points[0] as AnchorPoint, b = points[points.length - 1] as AnchorPoint;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, vis: Math.max(a.vis, b.vis), mirror: false };
}
