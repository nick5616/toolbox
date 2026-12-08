/**
 * Moods (SPEC §4.2), pure: 0..1 readings per face from its blendshapes and pose, and which moods are on (a user's
 * override wins; otherwise a reading ≥ 0.5). Wave 0 (architect): compile (W4) and the view (W6) use it.
 */
import { poseAngles } from "../face/geom";
import type { Face, Mood } from "../types";
import { MOODS } from "../types";

/** MediaPipe's 52 blendshape names in its output order (faces.json `shapes` use this order). */
export const BLENDSHAPE_NAMES = [
  "_neutral", "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "cheekPuff",
  "cheekSquintLeft", "cheekSquintRight", "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight",
  "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight", "eyeLookUpLeft", "eyeLookUpRight",
  "eyeSquintLeft", "eyeSquintRight", "eyeWideLeft", "eyeWideRight", "jawForward", "jawLeft", "jawOpen", "jawRight",
  "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft",
  "mouthLowerDownLeft", "mouthLowerDownRight", "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight",
  "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper", "mouthSmileLeft", "mouthSmileRight",
  "mouthStretchLeft", "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight",
] as const;
export type BlendshapeName = (typeof BLENDSHAPE_NAMES)[number];

const INDEX = new Map<string, number>(BLENDSHAPE_NAMES.map((n, i) => [n, i]));
/** A blendshape's index in faces.json order. */
export function shapeIndex(name: BlendshapeName): number {
  return INDEX.get(name) as number;
}

export const MOOD_ON = 0.5;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Each mood's reading, 0..1. */
export function moodReadings(face: Pick<Face, "shapes" | "pose">): Record<Mood, number> {
  const s = (n: BlendshapeName) => face.shapes[shapeIndex(n)] ?? 0;
  const bl = s("eyeBlinkLeft");
  const br = s("eyeBlinkRight");
  const wink = Math.max(bl, br) > 0.6 ? Math.abs(bl - br) : 0;
  return {
    smile: clamp01((s("mouthSmileLeft") + s("mouthSmileRight")) / 2),
    "mouth-open": clamp01(s("jawOpen")),
    "eyes-closed": clamp01(Math.min(bl, br)),
    wink: clamp01(wink),
    "brows-up": clamp01(s("browInnerUp")),
    kiss: clamp01(s("mouthPucker")),
    "cheek-puff": clamp01(s("cheekPuff")),
    "head-tilt": clamp01(Math.abs(poseAngles(face.pose).roll) / 25),
  };
}

/** Whether a mood is on for a face (its override, else reading ≥ 0.5). */
export function moodOn(face: Pick<Face, "shapes" | "pose" | "moods">, mood: Mood): boolean {
  const o = face.moods[mood];
  if (typeof o === "boolean") return o;
  return moodReadings(face)[mood] >= MOOD_ON;
}

/** Every mood that is on for a face. */
export function moodsOn(face: Pick<Face, "shapes" | "pose" | "moods">): Set<Mood> {
  const r = moodReadings(face);
  const out = new Set<Mood>();
  for (const m of MOODS) {
    const o = face.moods[m];
    if (typeof o === "boolean" ? o : r[m] >= MOOD_ON) out.add(m);
  }
  return out;
}
