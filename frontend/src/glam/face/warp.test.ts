import { describe, expect, it } from "vitest";
import type { ShapeLayer, Warp } from "../types";
import { SHAPE_FIELDS } from "../types";
import { syntheticFace } from "./testing";
import { BOX_GROW, buildWarps, fieldJacobian, forwardPoints, inversePoint, MAX_GRADIENT, MAX_WARPS_PER_FACE, warpStrength } from "./warp";

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomShape(r: () => number): ShapeLayer {
  const s: ShapeLayer = {};
  for (const k of SHAPE_FIELDS) s[k] = Math.round((r() * 2 - 1) * 100) / 100;
  s.wobble = r() < 0.5 ? r() : 0;
  return s;
}

const AMOUNTS = [1, 1.5];
function scaled(ws: Warp[], amount: number): Warp[] {
  return ws.map((w) => ({ ...w, s: w.s * amount, wob: w.wob * amount }));
}

describe("buildWarps", () => {
  it("is empty for an empty or all-zero layer", () => {
    const sf = syntheticFace();
    expect(buildWarps(sf.face, {}, 1, 0)).toEqual([]);
    expect(buildWarps(sf.face, { eyes: 0, faceSlim: 0, mirror: "left" }, 1, 0)).toEqual([]);
    expect(forwardPoints(sf.pts, [], 1)).toEqual(sf.pts);
  });

  it("has at most 24 warps and every strength finite", () => {
    const sf = syntheticFace({ aspect: 1.5, yaw: 12, roll: -8 });
    const all: ShapeLayer = { eyes: 1, faceSlim: 1, jaw: 1, chin: 1, nose: 1, lips: 1, smile: 1, forehead: 1, head: 1, cheeks: 1, wobble: 1 };
    const ws = buildWarps(sf.face, all, 1.5, 1);
    expect(ws.length).toBeGreaterThan(10);
    expect(ws.length).toBeLessThanOrEqual(MAX_WARPS_PER_FACE);
    for (const w of ws) expect(Number.isFinite(w.s) && Number.isFinite(w.r) && w.r > 0).toBe(true);
  });

  it("never folds: the Jacobian stays positive with norm under the bound (random layers, amounts 1 and 1.5, several poses)", () => {
    const r = rng(11);
    const poses = [{}, { yaw: 25, roll: 10, aspect: 1.5 }, { pitch: -15, roll: -20, aspect: 0.75, height: 0.6 }];
    for (const pose of poses) {
      const sf = syntheticFace(pose);
      const [bx, by, bw, bh] = sf.face.box;
      for (let trial = 0; trial < 12; trial++) {
        const ws = buildWarps(sf.face, randomShape(r), sf.aspect, r() * 2 - 1);
        for (const amount of AMOUNTS) {
          const sw = scaled(ws, amount);
          const N = 36;
          for (let gy = 0; gy <= N; gy++) {
            for (let gx = 0; gx <= N; gx++) {
              const x = (bx + bw / 2 + ((gx / N - 0.5) * bw * BOX_GROW)) * sf.aspect;
              const y = by + bh / 2 + (gy / N - 0.5) * bh * BOX_GROW;
              const j = fieldJacobian(sw, x, y);
              expect(j.det, `det at ${gx},${gy}`).toBeGreaterThan(0.05);
              expect(j.norm).toBeLessThan(MAX_GRADIENT * amount + 1e-6);
            }
          }
        }
      }
    }
  });

  it("moves nothing beyond 1.6 x the face box", () => {
    const r = rng(5);
    const sf = syntheticFace({ cx: 0.45, cy: 0.5, height: 0.3, aspect: 1.3 });
    const [bx, by, bw, bh] = sf.face.box;
    const cx = bx + bw / 2, cy = by + bh / 2;
    for (let trial = 0; trial < 10; trial++) {
      const ws = buildWarps(sf.face, randomShape(r), sf.aspect, r() * 2 - 1);
      const pts: number[] = [];
      for (let i = 0; i < 400; i++) {
        const x = r(), y = r();
        const inside = Math.abs(x - cx) <= (bw * BOX_GROW) / 2 + 1e-6 && Math.abs(y - cy) <= (bh * BOX_GROW) / 2 + 1e-6;
        if (!inside) pts.push(x, y);
      }
      const moved = forwardPoints(pts, ws, sf.aspect, 700);
      for (let i = 0; i < pts.length; i++) expect(moved[i]).toBeCloseTo(pts[i] as number, 6);
    }
  });

  it("is the identity at t = 0 for wobble, and moves for t > 0", () => {
    const sf = syntheticFace();
    const ws = buildWarps(sf.face, { wobble: 1 }, 1, 0);
    expect(ws.length).toBeGreaterThan(0);
    expect(ws.every((w) => w.s === 0 && w.wob > 0)).toBe(true);
    const at0 = forwardPoints(sf.pts, ws, 1, 0);
    expect(Array.from(at0)).toEqual(Array.from(sf.pts));
    const later = forwardPoints(sf.pts, ws, 1, 400);
    let moved = 0;
    for (let i = 0; i < later.length; i++) moved = Math.max(moved, Math.abs((later[i] as number) - (sf.pts[i] as number)));
    expect(moved).toBeGreaterThan(1e-3);
    for (const w of ws) expect(warpStrength(w, 0)).toBe(w.s);
  });

  it("does what the fields say (eyes bigger, slim narrower, brows up)", () => {
    const sf = syntheticFace();
    const width = (p: ArrayLike<number>, a: number, b: number) => Math.abs((p[a * 2] as number) - (p[b * 2] as number));
    const big = forwardPoints(sf.pts, buildWarps(sf.face, { eyes: 1 }, 1, 0), 1);
    expect(width(big, 33, 133)).toBeGreaterThan(width(sf.pts, 33, 133) * 1.1);
    const small = forwardPoints(sf.pts, buildWarps(sf.face, { eyes: -1 }, 1, 0), 1);
    expect(width(small, 33, 133)).toBeLessThan(width(sf.pts, 33, 133) * 0.9);
    const slim = forwardPoints(sf.pts, buildWarps(sf.face, { faceSlim: 1 }, 1, 0), 1);
    expect(width(slim, 172, 397)).toBeLessThan(width(sf.pts, 172, 397) * 0.97);
    const up = forwardPoints(sf.pts, buildWarps(sf.face, {}, 1, 1), 1);
    expect(up[105 * 2 + 1] as number).toBeLessThan(sf.pts[105 * 2 + 1] as number); // y down: smaller = higher
    const lips = forwardPoints(sf.pts, buildWarps(sf.face, { lips: 1 }, 1, 0), 1);
    expect(width(lips, 61, 291)).toBeGreaterThan(width(sf.pts, 61, 291) * 1.05);
  });

  it("the shader's 3-step inverse lands close to the true inverse", () => {
    const sf = syntheticFace();
    const ws = buildWarps(sf.face, { eyes: 0.8, faceSlim: 0.8, lips: 0.7, cheeks: 0.6 }, 1, 0);
    const fwd = forwardPoints(sf.pts, ws, 1);
    let worst = 0;
    for (const i of [33, 133, 61, 291, 50, 280, 172, 397, 152]) {
      const [sx, sy] = inversePoint(fwd[i * 2] as number, fwd[i * 2 + 1] as number, ws, 3);
      worst = Math.max(worst, Math.hypot(sx - (sf.pts[i * 2] as number), sy - (sf.pts[i * 2 + 1] as number)));
    }
    expect(worst).toBeLessThan(0.004);
  });
});
