import { describe, expect, it } from "vitest";
import { BLENDSHAPES, type Face } from "../types";
import { BLENDSHAPE_NAMES, moodOn, moodReadings, moodsOn, shapeIndex } from "./moods";

function face(set: Record<string, number> = {}, rollDeg = 0, moods: Face["moods"] = {}): Face {
  const shapes = new Float32Array(BLENDSHAPES);
  for (const [k, v] of Object.entries(set)) shapes[shapeIndex(k as (typeof BLENDSHAPE_NAMES)[number])] = v;
  const a = (rollDeg * Math.PI) / 180;
  // Roll about z: positive image-clockwise tilt = negative angle in a y-up frame.
  const c = Math.cos(-a), s = Math.sin(-a);
  const pose = new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1]);
  return { box: [0.3, 0.3, 0.4, 0.4], score: 1, pts: new Float32Array(478 * 3), shapes, pose, moods };
}

describe("moods", () => {
  it("has MediaPipe's 52 names", () => {
    expect(BLENDSHAPE_NAMES.length).toBe(BLENDSHAPES);
    expect(shapeIndex("eyeBlinkLeft")).toBe(9);
    expect(shapeIndex("jawOpen")).toBe(25);
    expect(shapeIndex("mouthSmileRight")).toBe(45);
  });

  it("reads smiles, open mouths, winks and closed eyes", () => {
    expect(moodReadings(face({ mouthSmileLeft: 0.8, mouthSmileRight: 0.6 })).smile).toBeCloseTo(0.7);
    expect(moodOn(face({ jawOpen: 0.7 }), "mouth-open")).toBe(true);
    expect(moodOn(face({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.1 }), "wink")).toBe(true);
    expect(moodOn(face({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }), "wink")).toBe(false);
    expect(moodOn(face({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }), "eyes-closed")).toBe(true);
    expect(moodsOn(face()).size).toBe(0);
  });

  it("reads a head tilt from the pose", () => {
    expect(moodOn(face({}, 20), "head-tilt")).toBe(true);
    expect(moodOn(face({}, -20), "head-tilt")).toBe(true);
    expect(moodOn(face({}, 5), "head-tilt")).toBe(false);
  });

  it("lets the user's overrides win", () => {
    expect(moodOn(face({}, 0, { smile: true }), "smile")).toBe(true);
    expect(moodOn(face({ mouthSmileLeft: 1, mouthSmileRight: 1 }, 0, { smile: false }), "smile")).toBe(false);
  });
});
