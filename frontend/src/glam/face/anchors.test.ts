import { describe, expect, it } from "vitest";
import { synthFace, synthPoints, type SynthPose } from "../art/synthface";
import { ANCHORS, PAIRED_ANCHORS } from "../types";
import {
  anchorPoints, earsIso, eyesIso, faceGeometry, FACE_WIDTH_IPDS, geoFromPoints, headRoll, LM, pairCentre, sideVisibility, squash,
} from "./anchors";
import { CANONICAL_POSITIONS } from "./mesh";

const ASPECT = 0.75;
const geo = (p: SynthPose = {}) => faceGeometry(synthFace({ aspect: ASPECT, ...p }), ASPECT);
const pos = (i: number): [number, number, number] => [CANONICAL_POSITIONS[i * 3] as number, CANONICAL_POSITIONS[i * 3 + 1] as number, CANONICAL_POSITIONS[i * 3 + 2] as number];
const one = (a: (typeof ANCHORS)[number], g = geo()) => anchorPoints(a, g)[0] as NonNullable<ReturnType<typeof anchorPoints>[number]>;

describe("landmark indices against the canonical mesh", () => {
  it("are where the names say (x to image right, y up, z to the viewer)", () => {
    expect(pos(LM.noseTip)[2]).toBeGreaterThan(7); // the nose is the most forward
    expect(pos(LM.chin)[1]).toBeLessThan(-9); // the lowest point
    expect(pos(LM.foreheadTop)[1]).toBeGreaterThan(8); // the highest
    expect(pos(LM.glabella)[1]).toBeLessThan(pos(LM.foreheadTop)[1] as number);
    expect(pos(LM.glabella)[1]).toBeGreaterThan(pos(LM.noseBridge)[1] as number);
    const pairs: Array<[number, number]> = [
      [LM.eyeOuterImgLeft, LM.eyeOuterImgRight], [LM.eyeInnerImgLeft, LM.eyeInnerImgRight], [LM.mouthImgLeft, LM.mouthImgRight],
      [LM.cheekImgLeft, LM.cheekImgRight], [LM.cheek2ImgLeft, LM.cheek2ImgRight], [LM.templeImgLeft, LM.templeImgRight],
      [LM.edgeImgLeft, LM.edgeImgRight], [LM.browImgLeft, LM.browImgRight],
    ];
    for (const [left, right] of pairs) {
      expect(pos(left)[0]).toBeLessThan(-1);
      expect(pos(right)[0]).toBeGreaterThan(1);
      expect(pos(left)[0]).toBeCloseTo(-(pos(right)[0] as number), 1); // mirror images
      expect(pos(left)[1]).toBeCloseTo(pos(right)[1] as number, 1);
    }
    expect(pos(LM.mouthTop)[1]).toBeGreaterThan(pos(LM.mouthBottom)[1] as number);
    expect(pos(LM.noseTip)[1]).toBeGreaterThan(pos(LM.mouthTop)[1] as number);
    expect(pos(LM.browImgLeft)[1]).toBeGreaterThan(pos(LM.eyeOuterImgLeft)[1] as number);
    expect(pos(LM.edgeImgLeft)[0]).toBeLessThan(pos(LM.cheekImgLeft)[0] as number);
    expect(pos(LM.edgeImgLeft)[0]).toBeLessThan(pos(LM.templeImgLeft)[0] as number + 0.5);
  });
});

describe("an upright, frontal face", () => {
  const g = geo();
  it("measures the face in photo-width fractions", () => {
    expect(g.faceWidth).toBeGreaterThan(0.32);
    expect(g.faceWidth).toBeLessThan(0.36);
    expect(g.ipd * FACE_WIDTH_IPDS).toBeGreaterThan(g.faceWidth * 0.8);
    expect(g.ipd * FACE_WIDTH_IPDS).toBeLessThan(g.faceWidth * 1.2);
    expect(g.right[0]).toBeCloseTo(1, 2);
    expect(g.up[1]).toBeCloseTo(-1, 2);
    expect(headRoll(g)).toBeCloseTo(0, 2);
  });
  it("puts anchors from the head top down to the shoulders, on the midline", () => {
    const y = (a: (typeof ANCHORS)[number]) => one(a, g).y;
    expect(y("head-top")).toBeLessThan(y("forehead"));
    expect(y("forehead")).toBeLessThan(y("brows"));
    expect(y("brows")).toBeLessThan(y("nose"));
    expect(y("nose")).toBeLessThan(y("mouth"));
    expect(y("mouth")).toBeLessThan(y("chin"));
    expect(y("chin")).toBeLessThan(y("shoulders"));
    expect(y("around-head")).toBeLessThan(y("face"));
    expect(y("eyes")).toBeLessThan(y("nose"));
    for (const a of ["head-top", "forehead", "brows", "nose", "mouth", "chin", "face", "around-head", "shoulders"] as const) expect(one(a, g).x).toBeCloseTo(0.5, 2);
  });
  it("puts the head top above the hairline by about a quarter of a face height (on top of the hair)", () => {
    const top = pos(LM.foreheadTop)[1] as number;
    const hairline = geo().pts[LM.foreheadTop * 2 + 1] as number;
    const ht = one("head-top", g).y;
    expect(ht).toBeLessThan(hairline);
    const faceH = g.faceHeight * g.aspect; // isotropic = photo-height units
    expect((hairline - ht) / faceH).toBeGreaterThan(0.12);
    expect((hairline - ht) / faceH).toBeLessThan(0.4);
    expect(top).toBeGreaterThan(0);
  });
  it("gives paired anchors left-then-right, mirrored on the right, fully visible", () => {
    for (const a of ANCHORS) {
      const pts = anchorPoints(a, g);
      expect(pts.length, a).toBe(PAIRED_ANCHORS.has(a) ? 2 : 1);
      for (const p of pts) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y), a).toBe(true);
        expect(p.vis, a).toBe(1);
      }
      if (pts.length === 2) {
        expect((pts[0] as { x: number }).x, a).toBeLessThan((pts[1] as { x: number }).x);
        expect((pts[0] as { mirror: boolean }).mirror).toBe(false);
        expect((pts[1] as { mirror: boolean }).mirror).toBe(true);
      }
    }
  });
  it("puts the eyes at the iris centres and the ears outside the face edge", () => {
    const [l, r] = anchorPoints("eyes", g);
    const [ei, ej] = eyesIso(g);
    expect((l as { x: number }).x * ASPECT).toBeCloseTo(ei[0], 5);
    expect((r as { x: number }).x * ASPECT).toBeCloseTo(ej[0], 5);
    const [el, er] = earsIso(g);
    expect(el[0]).toBeLessThan((g.pts[LM.edgeImgLeft * 2] as number) * ASPECT);
    expect(er[0]).toBeGreaterThan((g.pts[LM.edgeImgRight * 2] as number) * ASPECT);
    expect(anchorPoints("left-eye", g)[0]?.x).toBeLessThan(anchorPoints("right-eye", g)[0]?.x as number);
    expect(anchorPoints("left-cheek", g)[0]?.x).toBeLessThan(anchorPoints("right-cheek", g)[0]?.x as number);
  });
  it("has a forward direction near zero", () => {
    expect(Math.hypot(g.fwd[0], g.fwd[1])).toBeLessThan(0.15);
  });
  it("centres pairs", () => {
    const c = pairCentre(anchorPoints("eyes", g));
    expect(c.x).toBeCloseTo(0.5, 2);
    expect(c.mirror).toBe(false);
  });
});

describe("a rolled face", () => {
  it("rotates the head top with the roll (clockwise puts it to the right)", () => {
    for (const roll of [30, -30, 60]) {
      const g = geo({ roll });
      const c = one("face", g), t = one("head-top", g);
      const dx = (t.x - c.x) * ASPECT, dy = t.y - c.y;
      // the up vector from the centre to the head top, measured from straight up (clockwise positive)
      const angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
      expect(angle).toBeGreaterThan(roll - 6);
      expect(angle).toBeLessThan(roll + 6);
      expect((headRoll(g) * 180) / Math.PI).toBeGreaterThan(roll - 3);
      expect((headRoll(g) * 180) / Math.PI).toBeLessThan(roll + 3);
    }
  });
  it("keeps head top above the forehead for a tilted but upright-ish face", () => {
    const g = geo({ roll: 20 });
    expect(one("head-top", g).y).toBeLessThan(one("forehead", g).y);
  });
});

describe("a turned face", () => {
  it("fades the side that turns away (|yaw| > 50°)", () => {
    const a = anchorPoints("ears", geo({ yaw: 65 }));
    expect((a[0] as { vis: number }).vis).toBe(1);
    expect((a[1] as { vis: number }).vis).toBeLessThan(0.45);
    const b = anchorPoints("cheeks", geo({ yaw: -65 }));
    expect((b[0] as { vis: number }).vis).toBeLessThan(0.45);
    expect((b[1] as { vis: number }).vis).toBe(1);
    const c = anchorPoints("eyes", geo({ yaw: 40 }));
    expect((c[0] as { vis: number }).vis).toBe(1);
    expect((c[1] as { vis: number }).vis).toBe(1);
    expect(sideVisibility(90, 1)).toBe(0);
    expect(sideVisibility(0, 1)).toBe(1);
    expect(sideVisibility(50, 1)).toBe(1);
  });
  it("reads the forward direction from the points", () => {
    expect(geo({ yaw: 40 }).fwd[0]).toBeGreaterThan(0.45);
    expect(geo({ yaw: -40 }).fwd[0]).toBeLessThan(-0.45);
    expect(Math.abs(geo({ yaw: 40 }).fwd[1])).toBeLessThan(0.15);
  });
  it("squashes a turned or tipped head's sprites", () => {
    expect(squash(0, 0)).toEqual({ sx: 1, sy: 1 });
    expect(squash(50, 0).sx).toBeLessThan(0.9);
    expect(squash(90, 90).sx).toBeGreaterThanOrEqual(0.6);
    expect(squash(0, 60).sy).toBeLessThan(1);
    expect(squash(0, 90).sy).toBeGreaterThanOrEqual(0.78);
  });
});

describe("geometry from points", () => {
  it("works without iris points (the outer eye corners stand in)", () => {
    const full = synthPoints({ aspect: ASPECT });
    const g = geoFromPoints(full.subarray(0, 468 * 2), ASPECT, { ipd: 0.15, yaw: 0, pitch: 0, roll: 0 });
    expect(anchorPoints("eyes", g)).toHaveLength(2);
    expect(g.right[0]).toBeCloseTo(1, 2);
  });
  it("is isotropic: the same face in a wide photo has the same shape", () => {
    const wide = faceGeometry(synthFace({ aspect: 2, width: 0.2 }), 2);
    const tall = faceGeometry(synthFace({ aspect: 0.5, width: 0.5 }), 0.5);
    // face height / face width in true units is the same
    expect((wide.faceHeight * 2) / wide.faceWidth / 2).toBeCloseTo((tall.faceHeight * 0.5) / tall.faceWidth / 0.5, 1);
  });
});
