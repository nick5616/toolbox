import { describe, expect, it } from "vitest";
import { hash21, hexToLin, linearToOklab, linearToSrgb, lch, oklabToLinear, smoothstep, srgbToLinear, type Vec3 } from "./color";
import { irisSolid, irisTint, pupilKeep, whitesLab } from "./eyes";
import { HAIR_DARKEN_CAP, HAIR_LIFT_CAP, hairLab, hairShine, hairU, ombreTarget, rainbowTarget, rootsWeight, shineBand } from "./hair";
import { blushLab, lipLab, lipOmbre, lipSpec, shadowWeight } from "./makeup";
import { glitterFlake, paintMatte, shimmerGlint } from "./paint";
import { NO_SKIN, skinMeanLab, skinPixel, type SkinParams, type SkinPixel } from "./skin";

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
const near = (a: Vec3, b: Vec3, eps = 1e-6) => a.every((v, i) => Math.abs(v - (b[i] as number)) < eps);

describe("colour helpers", () => {
  it("OKLab round-trips and has the right anchors", () => {
    const r = rng(1);
    for (let i = 0; i < 200; i++) {
      const c: Vec3 = [r(), r(), r()];
      expect(near(oklabToLinear(linearToOklab(c)), c, 2e-5)).toBe(true);
    }
    expect(linearToOklab([1, 1, 1])[0]).toBeCloseTo(1, 3);
    expect(linearToOklab([0, 0, 0])[0]).toBeCloseTo(0, 6);
    const grey = linearToOklab([0.2, 0.2, 0.2]);
    expect(Math.abs(grey[1]) + Math.abs(grey[2])).toBeLessThan(1e-3);
  });
  it("sRGB, hex and hash helpers", () => {
    expect(linearToSrgb(srgbToLinear(0.37))).toBeCloseTo(0.37, 6);
    expect(hexToLin("#ffffff")).toEqual([1, 1, 1]);
    expect(hexToLin("nope")[0]).toBeGreaterThan(0);
    expect(hash21(3, 4)).toBe(hash21(3, 4));
    expect(hash21(3, 4)).not.toBe(hash21(4, 3));
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    const c = lch(0.7, 0.1, 90);
    expect(c[0]).toBe(0.7);
    expect(Math.hypot(c[1], c[2])).toBeCloseTo(0.1, 6);
  });
});

/** A patch of synthetic skin: a tone with blotches, pores and a smooth gradient, like a face's skin pixels. */
function skinPatch(n: number, seed: number, tone: Vec3) {
  const r = rng(seed);
  const pixels: SkinPixel[] = [];
  const base = tone;
  for (let i = 0; i < n; i++) {
    const blot = (r() - 0.5) * 0.04;
    const pore = (r() - 0.5) * 0.02;
    const lab: Vec3 = [base[0] + blot + pore, base[1] + (r() - 0.5) * 0.02, base[2] + (r() - 0.5) * 0.02];
    const src = oklabToLinear(lab);
    const smoothed = oklabToLinear([base[0] + blot * 0.9, base[1] + (lab[1] - base[1]) * 0.3, base[2] + (lab[2] - base[2]) * 0.3]);
    pixels.push({ src, smoothed, mask: 0.7 + 0.3 * r(), zoneHigh: r() < 0.25 ? 1 : 0, zoneContour: r() < 0.2 ? 1 : 0 });
  }
  return pixels;
}
const TONES: Vec3[] = [
  linearToOklab(hexToLin("#f1c9a8")), // light
  linearToOklab(hexToLin("#c68642")), // medium
  linearToOklab(hexToLin("#8d5524")), // brown
  linearToOklab(hexToLin("#4a2c1a")), // deep
];

function areaMean(px: SkinPixel[], out: Vec3[]): Vec3 {
  return skinMeanLab(out, px.map((p) => p.mask));
}

describe("skin reference: the person's tone does not move", () => {
  const natural: SkinParams[] = [
    { smooth: 0.6, even: 0.5, glow: 0.3, keepTexture: 0.6, contour: 0, highlight: 0 },
    { smooth: 1, even: 1, glow: 0.5, keepTexture: 0.5, contour: 0, highlight: 0 },
    { smooth: 0.8, even: 0.8, glow: 0.4, keepTexture: 0.4, contour: 0, highlight: 0 },
  ];
  for (const [ti, tone] of TONES.entries()) {
    it(`mean OKLab L, a, b move ≤ 2 % for tone ${ti} under natural-strength smoothing, even and glow`, () => {
      const px = skinPatch(4000, 10 + ti, tone);
      const before = areaMean(px, px.map((p) => p.src));
      for (const prm of natural) {
        // stats = the face's own mean (what the stats pass measures)
        const stats = skinMeanLab(px.map((p) => p.src), px.map((p) => p.mask));
        const out = px.map((p) => skinPixel(p, stats, prm));
        const after = areaMean(px, out);
        expect(Math.abs(after[0] - before[0]) / Math.abs(before[0]), `L ${JSON.stringify(prm)}`).toBeLessThan(0.02);
        expect(Math.abs(after[1] - before[1]) / Math.abs(before[1]), `a ${JSON.stringify(prm)}`).toBeLessThan(0.02);
        expect(Math.abs(after[2] - before[2]) / Math.abs(before[2]), `b ${JSON.stringify(prm)}`).toBeLessThan(0.02);
      }
    });
  }

  it("even pulls the chroma variance in and keeps the mean (a, b) exactly; it never touches L", () => {
    const px = skinPatch(3000, 5, TONES[1] as Vec3);
    const stats = skinMeanLab(px.map((p) => p.src), px.map((p) => p.mask));
    const prm: SkinParams = { ...NO_SKIN, even: 1 };
    const out = px.map((p) => skinPixel({ ...p, mask: 1 }, stats, prm));
    const lab = out.map(linearToOklab);
    const src = px.map((p) => linearToOklab(p.src));
    const variance = (xs: Vec3[], k: 1 | 2) => {
      const m = xs.reduce((s, x) => s + x[k], 0) / xs.length;
      return xs.reduce((s, x) => s + (x[k] - m) ** 2, 0) / xs.length;
    };
    expect(variance(lab, 1)).toBeLessThan(variance(src, 1) * 0.1);
    expect(variance(lab, 2)).toBeLessThan(variance(src, 2) * 0.1);
    lab.forEach((l, i) => expect(l[0]).toBeCloseTo((src[i] as Vec3)[0], 4));
    const mean = (xs: Vec3[], k: 1 | 2) => xs.reduce((s, x) => s + x[k], 0) / xs.length;
    // the face mean is mask-weighted, the check is unweighted: close, not equal
    expect(Math.abs(mean(lab, 1) - mean(src, 1))).toBeLessThan(0.002);
  });

  it("is an exact identity with everything off or outside the mask", () => {
    const px = skinPatch(50, 2, TONES[0] as Vec3);
    const stats: Vec3 = [0.7, 0.05, 0.06];
    for (const p of px) {
      const a = skinPixel(p, stats, NO_SKIN);
      const b = skinPixel({ ...p, mask: 0 }, stats, { smooth: 1, even: 1, glow: 1, keepTexture: 0, contour: 1, highlight: 1 });
      expect(near(a, p.src, 2e-5)).toBe(true);
      expect(near(b, p.src, 2e-5)).toBe(true);
    }
  });

  it("keepTexture 1 keeps every pore; keepTexture 0 smooths fully", () => {
    const p = skinPatch(1, 3, TONES[1] as Vec3)[0] as SkinPixel;
    const stats: Vec3 = [0.7, 0, 0];
    const keep = skinPixel({ ...p, mask: 1 }, stats, { ...NO_SKIN, smooth: 1, keepTexture: 1 });
    const full = skinPixel({ ...p, mask: 1 }, stats, { ...NO_SKIN, smooth: 1, keepTexture: 0 });
    expect(near(keep, p.src, 2e-5)).toBe(true);
    expect(near(full, p.smoothed, 2e-5)).toBe(true);
  });

  it("contour darkens and highlight lightens relative to the person's own colour", () => {
    const p: SkinPixel = { src: [0.4, 0.25, 0.18], smoothed: [0.4, 0.25, 0.18], mask: 1, zoneHigh: 1, zoneContour: 1 };
    const stats: Vec3 = [0.7, 0.05, 0.06];
    const dark = skinPixel(p, stats, { ...NO_SKIN, contour: 1 });
    expect(dark[0]).toBeLessThan(0.4);
    // relative: the colour ratios survive
    expect(dark[1] / dark[0]).toBeCloseTo(0.25 / 0.4, 4);
    const light = skinPixel(p, stats, { ...NO_SKIN, highlight: 1 });
    expect(light[0]).toBeGreaterThan(0.4);
    expect(light[0]).toBeLessThan(0.8);
    const tinted = skinPixel(p, stats, { ...NO_SKIN, highlight: 1 }, hexToLin("#8fb4ff"));
    expect(tinted[2] / tinted[0]).toBeGreaterThan(light[2] / light[0]);
  });
});

describe("hair reference: recolour keeps the luminance structure", () => {
  const targets: Vec3[] = ["#ff3d9a", "#ffd9a0", "#1b2a6b", "#00c2a8", "#ffffff", "#000000"].map((h) => linearToOklab(hexToLin(h)));
  it("L' never decreases when L increases (order kept) for any target; lift and darken are capped", () => {
    for (const t of targets) {
      let prev = -Infinity;
      for (let L = 0.02; L <= 0.98; L += 0.01) {
        const out = hairLab([L, 0.02, 0.03], t);
        expect(out[0], `target L ${t[0]} at L ${L}`).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = out[0];
        expect(out[0] - L).toBeLessThanOrEqual(HAIR_LIFT_CAP + 1e-9);
        expect(L - out[0]).toBeLessThanOrEqual(HAIR_DARKEN_CAP + 1e-9);
      }
    }
  });
  it("dark hair is lifted only enough, and the hue and chroma go to the target", () => {
    const pink = linearToOklab(hexToLin("#ff3d9a"));
    const dark = hairLab([0.15, 0.0, 0.01], pink);
    expect(dark[0]).toBeGreaterThan(0.15);
    expect(dark[0]).toBeLessThan(pink[0]);
    expect(Math.atan2(dark[2], dark[1])).toBeCloseTo(Math.atan2(pink[2], pink[1]), 1);
    // already the target's lightness: nothing to lift
    expect(hairLab([pink[0], 0, 0], pink)[0]).toBeCloseTo(pink[0], 6);
  });
  it("ombre, roots, rainbow and shine behave", () => {
    const a: Vec3 = [0.5, 0.1, 0], b: Vec3 = [0.8, -0.1, 0.1];
    expect(near(ombreTarget(a, b, 0), a)).toBe(true);
    expect(near(ombreTarget(a, b, 1), b)).toBe(true);
    expect(hairU(0.7)).toBe(0);
    expect(hairU(-0.6)).toBe(1);
    expect(rootsWeight(0)).toBe(0);
    expect(rootsWeight(1)).toBe(1);
    expect(rainbowTarget(0, 0)[0]).toBe(0.78);
    expect(near(rainbowTarget(0.3, 0.2), rainbowTarget(0.3 + 1 / 1.3, 0.2), 1e-6)).toBe(true);
    const lit = hairShine([0.5, 0.1, 0.05], 1, shineBand(0.3));
    expect(lit[0]).toBeGreaterThan(0.5);
    expect(near(hairShine([0.5, 0.1, 0.05], 0, 1), [0.5, 0.1, 0.05])).toBe(true);
    expect(shineBand(0.3)).toBe(1);
  });
});

describe("makeup reference", () => {
  it("lips keep (1 − α) of their own light and shade, and take the colour's chroma", () => {
    const r = rng(9);
    const target = linearToOklab(hexToLin("#d6204f"));
    const lips = Array.from({ length: 500 }, () => [0.45 + (r() - 0.5) * 0.2, 0.06 + (r() - 0.5) * 0.02, 0.03 + (r() - 0.5) * 0.02] as Vec3);
    const out = lips.map((l) => lipLab(l, target, "matte", 1));
    const sd = (xs: Vec3[]) => {
      const m = xs.reduce((s, x) => s + x[0], 0) / xs.length;
      return Math.sqrt(xs.reduce((s, x) => s + (x[0] - m) ** 2, 0) / xs.length);
    };
    expect(sd(out) / sd(lips)).toBeCloseTo(1 - 0.62, 2);
    const am = out.reduce((s, x) => s + x[1], 0) / out.length;
    expect(am).toBeGreaterThan(0.1);
    expect(near(lipLab(lips[0] as Vec3, target, "gloss", 0), lips[0] as Vec3)).toBe(true);
  });
  it("gloss lifts more than satin, matte none, and spec 0 does nothing", () => {
    const lab: Vec3 = [0.6, 0.12, 0.05];
    expect(lipSpec(lab, "matte", 1)[0]).toBe(0.6);
    expect(lipSpec(lab, "gloss", 1)[0]).toBeGreaterThan(lipSpec(lab, "satin", 1)[0]);
    expect(near(lipSpec(lab, "gloss", 0), lab)).toBe(true);
    expect(near(lipOmbre([0.5, 0.1, 0], [0.7, 0.2, 0.1], 0), [0.5, 0.1, 0])).toBe(true);
  });
  it("blush only tints: lightness moves little, no weight = unchanged", () => {
    const skin: Vec3 = [0.72, 0.05, 0.06];
    const target = linearToOklab(hexToLin("#ff6d8a"));
    const out = blushLab(skin, target, 1);
    expect(Math.abs(out[0] - skin[0])).toBeLessThan(0.06);
    expect(out[1]).toBeGreaterThan(skin[1]);
    expect(near(blushLab(skin, target, 0), skin)).toBe(true);
  });
  it("shadow weights stay in 0..1 and fade from the lash line", () => {
    for (const st of ["wash", "smoky", "cut-crease", "halo", "graphic"] as const) {
      for (let t = 0; t <= 1.4; t += 0.05) for (let x = 0; x <= 1; x += 0.25) {
        const w = shadowWeight(st, t, x);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1.0001);
      }
    }
    expect(shadowWeight("wash", 0, 0.5)).toBe(1);
    expect(shadowWeight("wash", 1, 0.5)).toBe(0);
    expect(shadowWeight("graphic", 0.3, 0.5)).toBe(1);
    expect(shadowWeight("graphic", 0.8, 0.5)).toBe(0);
  });
});

describe("eyes reference", () => {
  it("iris tint keeps the order of lightness and caps the change; solid is mostly the colour", () => {
    const t = linearToOklab(hexToLin("#2fb5ff"));
    let prev = -Infinity;
    for (let L = 0.05; L <= 0.9; L += 0.02) {
      const o = irisTint([L, 0.01, 0.02], t, 1);
      expect(o[0]).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(Math.abs(o[0] - L)).toBeLessThanOrEqual(0.2 + 1e-9);
      prev = o[0];
    }
    const s = irisSolid([0.3, 0.01, 0.02], t, 1);
    expect(s[1]).toBeCloseTo(t[1], 6);
    expect(near(irisTint([0.3, 0.01, 0.02], t, 0), [0.3, 0.01, 0.02])).toBe(true);
    expect(pupilKeep(0.1)).toBe(1);
    expect(pupilKeep(0.8)).toBe(0);
  });
  it("whites only get lighter and less red, and only where already light", () => {
    const white: Vec3 = [0.9, 0.01, 0.02];
    const lash: Vec3 = [0.2, 0.01, 0.02];
    expect(whitesLab(white, 0.4, 1)[0]).toBeGreaterThan(0.9);
    expect(Math.abs(whitesLab(white, 0.4, 1)[1])).toBeLessThan(0.01);
    expect(near(whitesLab(lash, 0.5, 1), lash)).toBe(true);
    expect(near(whitesLab(white, 0.4, 0), white)).toBe(true);
    expect(near(whitesLab(white, 0, 1), white)).toBe(true);
  });
});

describe("paint reference", () => {
  it("matte is the identity at opacity 0 or alpha 0 and the colour at 1", () => {
    const c: Vec3 = [0.5, 0.3, 0.2];
    expect(near(paintMatte(c, [1, 0, 0], 1, 0), c)).toBe(true);
    expect(near(paintMatte(c, [1, 0, 0], 0, 1), c)).toBe(true);
    const o = paintMatte(c, [1, 0, 0], 1, 1);
    expect(o[0]).toBeGreaterThan(o[1]);
  });
  it("glints and flakes are seeded and sparse", () => {
    let glints = 0, flakes = 0;
    for (let x = 0; x < 60; x++) for (let y = 0; y < 60; y++) {
      if (shimmerGlint(x, y, 3, 0.25) > 0) glints++;
      if (glitterFlake(x, y, 3, 0.25) > 0) flakes++;
    }
    expect(glints).toBeGreaterThan(40);
    expect(glints).toBeLessThan(500);
    expect(flakes).toBeGreaterThan(500);
    expect(flakes).toBeLessThan(2000);
    expect(glitterFlake(4, 5, 3, 0.1)).toBe(glitterFlake(4, 5, 3, 0.1));
  });
});
