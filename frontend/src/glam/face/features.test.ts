import { describe, expect, it } from "vitest";
import { decodeF32 } from "../payload";
import { MAX_FACES, buildFeatures, F, FEAT_W, SKIN_SAMPLES, lightDir } from "./features";
import { facesKey } from "./gl";
import { canonicalOf, EYE_LEFT, EYE_RIGHT, LIPS_OUTER, BROW_RIGHT, BROW_LEFT, FACE_OVAL } from "./regions";
import { syntheticFace, poseMatrix } from "./testing";
import { poseAngles } from "./geom";

const tex = (f: Float32Array, i: number, face = 0) => Array.from(f.subarray((face * FEAT_W + i) * 4, (face * FEAT_W + i) * 4 + 4));

describe("synthetic faces", () => {
  it("poseMatrix round-trips through poseAngles", () => {
    for (const [yaw, pitch, roll] of [[0, 0, 0], [20, -10, 5], [-35, 15, -25]] as const) {
      const a = poseAngles(poseMatrix(yaw, pitch, roll));
      expect(a.yaw).toBeCloseTo(yaw, 4);
      expect(a.pitch).toBeCloseTo(pitch, 4);
      expect(a.roll).toBeCloseTo(roll, 4);
    }
  });
  it("projects the canonical mesh at the asked place and size", () => {
    const sf = syntheticFace({ aspect: 1.5, cx: 0.4, cy: 0.5, height: 0.4 });
    const [, , , bh] = sf.face.box;
    expect(bh).toBeCloseTo(0.4, 1);
    expect(sf.pts.length).toBe(478 * 2);
    const chin = sf.pts[152 * 2 + 1] as number, top = sf.pts[10 * 2 + 1] as number;
    expect(chin).toBeGreaterThan(top); // y down
    expect(sf.pass.ipd).toBeGreaterThan(0.05);
    expect(decodeF32(sf.pass.pts).length).toBe(956);
  });
});

describe("face features", () => {
  it("measures a frontal face in isotropic units", () => {
    const sf = syntheticFace({ aspect: 1.5, height: 0.4, cx: 0.5, cy: 0.5 });
    const f = buildFeatures([sf.pass], 1.5);
    expect(f.length).toBe(FEAT_W * 4 * MAX_FACES);
    const [cx, cy, H, ipd] = tex(f, F.CENTRE) as [number, number, number, number];
    expect(cx).toBeCloseTo(0.5 * 1.5, 2);
    expect(cy).toBeCloseTo(0.5, 1);
    expect(H).toBeCloseTo(0.4, 2);
    expect(ipd).toBeCloseTo(sf.pass.ipd * 1.5, 3);
    const [ux, uy, rx, ry] = tex(f, F.BASIS) as [number, number, number, number];
    expect(Math.hypot(ux, uy)).toBeCloseTo(1, 5);
    expect(uy).toBeLessThan(-0.99); // up is −y
    expect(rx).toBeCloseTo(1, 2);
    expect(ry).toBeCloseTo(0, 2);
  });
  it("tilts the basis with the roll and keeps eyes, mouth and lids where the points are", () => {
    const sf = syntheticFace({ height: 0.5, roll: 20, yaw: 10 });
    const f = buildFeatures([sf.pass], 1);
    const [ux, uy] = tex(f, F.BASIS) as [number, number];
    // up tilts away from straight by about the roll
    expect(Math.abs(Math.atan2(ux, -uy) * (180 / Math.PI))).toBeGreaterThan(15);
    const eyeR = tex(f, F.EYE_R), eyeL = tex(f, F.EYE_L);
    expect(eyeR[2]).toBeGreaterThan(0.04);
    expect(eyeR[3]).toBeGreaterThan(0.1);
    expect(eyeR[3]).toBeLessThan(0.6);
    expect(Math.hypot((eyeL[0] as number) - (eyeR[0] as number), (eyeL[1] as number) - (eyeR[1] as number))).toBeCloseTo(sf.pass.ipd, 2);
    const irisR = tex(f, F.IRIS_R);
    expect(Math.hypot((irisR[0] as number) - (eyeR[0] as number), (irisR[1] as number) - (eyeR[1] as number))).toBeLessThan(0.01);
    const mouth = tex(f, F.MOUTH);
    expect(mouth[2]).toBeGreaterThan(0.08);
    // upper lid polylines run outer → inner: first point is the outer corner (33), pairs per texel
    const first = tex(f, F.LID_UP_R);
    expect(first[0]).toBeCloseTo((sf.pts[33 * 2] as number), 4);
    expect(first[1]).toBeCloseTo((sf.pts[33 * 2 + 1] as number), 4);
    const last = tex(f, F.LID_UP_R + 4);
    expect(last[0]).toBeCloseTo(sf.pts[133 * 2] as number, 4);
    expect(last[2]).toBeCloseTo(sf.pts[133 * 2] as number, 4); // the ninth point repeats in the pair
    // the lid normal points up the face, the outward direction away from the nose
    const dir = tex(f, F.DIR_R);
    expect((dir[2] as number) * (ux as number) + (dir[3] as number) * (uy as number)).toBeGreaterThan(0);
    expect(dir[0]).toBeLessThan(0.2); // person's right eye: outward is image-left (negative x)
  });
  it("handles several faces (rows) and missing irises", () => {
    const a = syntheticFace({ cx: 0.3, n: 0 }), b = syntheticFace({ cx: 0.7, n: 1, height: 0.3 });
    const f = buildFeatures([a.pass, b.pass], 1);
    expect((tex(f, F.CENTRE, 1)[0] as number) > (tex(f, F.CENTRE, 0)[0] as number)).toBe(true);
    expect(tex(f, F.CENTRE, 2)).toEqual([0, 0, 0, 0]);
    const l = lightDir(0);
    expect(Math.hypot(l[0], l[1])).toBeCloseTo(1, 6);
    expect(l[1]).toBeLessThan(0);
  });
  it("the skin sample vertices are on skin: inside the oval, away from the eyes, brows and lips", () => {
    expect(SKIN_SAMPLES.length).toBeGreaterThan(20);
    expect(SKIN_SAMPLES.length).toBeLessThanOrEqual(64);
    const inside = (poly: Array<[number, number]>, x: number, y: number) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i] as [number, number];
        const [xj, yj] = poly[j] as [number, number];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const poly = (ids: readonly number[]) => ids.map((i) => [canonicalOf(i)[0], canonicalOf(i)[1]] as [number, number]);
    const oval = poly(FACE_OVAL);
    for (const v of SKIN_SAMPLES) {
      const [x, y] = canonicalOf(v);
      expect(inside(oval, x, y), `vertex ${v} in the oval`).toBe(true);
      for (const ids of [EYE_RIGHT, EYE_LEFT, LIPS_OUTER, BROW_RIGHT, BROW_LEFT]) expect(inside(poly(ids), x, y), `vertex ${v} not in a feature`).toBe(false);
    }
  });
  it("facesKey changes with the points and the aspect, and is stable per array", () => {
    const a = syntheticFace({ cx: 0.4 }).pass, b = syntheticFace({ cx: 0.41 }).pass;
    const fa = [a], fb = [b];
    expect(facesKey(fa, 1)).toBe(facesKey(fa, 1));
    expect(facesKey(fa, 1)).not.toBe(facesKey(fb, 1));
    expect(facesKey(fa, 1)).not.toBe(facesKey(fa, 1.5));
  });
});
