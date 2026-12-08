import { describe, expect, it } from "vitest";
import { applyAmount } from "./amount";
import { BUILT_IN_LOOKS } from "./looks";
import type { GlamLook } from "./types";
import { validateLook } from "./validate";

const full: GlamLook = {
  v: 1, id: "full", name: "Full", collection: "mine", blurb: "", tags: [],
  skin: { smooth: 0.6, even: 0.4, glow: 0.8, keepTexture: 0.5, body: true },
  shape: { eyes: 0.5, faceSlim: -0.8, mirror: "left", wobble: 0.6 },
  makeup: {
    lips: { color: "#c2185b", finish: "gloss", amount: 0.8 },
    blush: { color: "#ff8fb1", placement: "apple", amount: 0.5 },
    shadow: { colors: ["#8e24aa"], style: "wash", amount: 0.7, shimmer: 0.3 },
    liner: { color: "#000000", style: "wing", amount: 0.6 },
    lashes: { style: "doll", amount: 0.9 },
    brows: { fill: 0.4, lift: -0.5 },
    contour: { amount: 0.3 },
    highlight: { amount: 0.5, color: "#ffe0b2" },
  },
  eyes: { iris: { color: "#40c4ff", style: "galaxy", amount: 0.9 }, sparkle: 0.5, brighten: 0.3 },
  hair: { color: "#f48fb1", style: "ombre", amount: 0.8, shine: 0.4 },
  paint: [{ design: "freckles", colors: ["#ffd54f"], finish: "glitter", opacity: 0.8, seed: 3 }],
  stickers: [{ art: "heart", anchor: "face", scale: 1.5, motion: "bob", behind: false }],
  color: { look: "teal-orange", wild: 0.4 },
  fx: [{ kind: "hearts", emit: "screen", amount: 0.6, size: 2, speed: 1.5, seed: 4 }],
  frame: { kind: "polaroid", text: "{date}" },
  reactions: [{ when: "smile", fx: { kind: "sparkles", emit: "around-head", amount: 0.4, size: 1, speed: 1 } }],
};

describe("applyAmount", () => {
  it("is the same look at 1 and does not change its input", () => {
    const copy = structuredClone(full);
    expect(applyAmount(full, 1)).toEqual(full);
    expect(full).toEqual(copy);
  });

  it("scales every strength and leaves sizes, speeds, colours and counts alone", () => {
    const h = applyAmount(full, 0.5);
    expect(h.skin).toEqual({ smooth: 0.3, even: 0.2, glow: 0.4, keepTexture: 0.5, body: true });
    expect(h.shape).toEqual({ eyes: 0.25, faceSlim: -0.4, mirror: "left", wobble: 0.3 });
    expect(h.makeup?.lips).toEqual({ color: "#c2185b", finish: "gloss", amount: 0.4 });
    expect(h.makeup?.shadow?.shimmer).toBe(0.3);
    expect(h.makeup?.brows).toEqual({ fill: 0.2, lift: -0.25 });
    expect(h.makeup?.highlight?.amount).toBe(0.25);
    expect(h.eyes).toEqual({ iris: { color: "#40c4ff", style: "galaxy", amount: 0.45 }, sparkle: 0.25, brighten: 0.15 });
    expect(h.hair?.amount).toBe(0.4);
    expect(h.hair?.shine).toBe(0.4);
    expect(h.paint?.[0]?.opacity).toBe(0.4);
    expect(h.paint?.[0]?.seed).toBe(3);
    expect(h.stickers).toEqual(full.stickers);
    expect(h.color?.wild).toBe(0.2);
    expect(h.fx?.[0]).toEqual({ kind: "hearts", emit: "screen", amount: 0.3, size: 2, speed: 1.5, seed: 4 });
    expect(h.reactions?.[0]?.fx?.amount).toBe(0.2);
    expect(h.frame).toEqual(full.frame);
  });

  it("clamps at 1.5 to each range", () => {
    const h = applyAmount(full, 1.5);
    expect(h.skin?.smooth).toBeCloseTo(0.9);
    expect(h.skin?.glow).toBe(1);
    expect(h.shape?.faceSlim).toBe(-1);
    expect(h.shape?.eyes).toBeCloseTo(0.75);
    expect(h.makeup?.lashes?.amount).toBe(1);
    expect(h.eyes?.brighten).toBeCloseTo(0.45);
    expect(h.fx?.[0]?.amount).toBeCloseTo(0.9);
    // Above 1.5 is treated as 1.5.
    expect(applyAmount(full, 9)).toEqual(h);
    expect(validateLook(h).ok).toBe(true);
  });

  it("is an exact identity at 0 (every strength 0, no frame)", () => {
    const z = applyAmount(full, 0);
    expect(z.frame).toBeUndefined();
    expect(z.skin).toEqual({ smooth: 0, even: 0, glow: 0, keepTexture: 0.5, body: true });
    expect(z.shape).toEqual({ eyes: 0, faceSlim: 0, mirror: "left", wobble: 0 });
    expect(Object.is(z.shape?.faceSlim, -0)).toBe(false);
    expect(z.makeup?.lips?.amount).toBe(0);
    expect(z.makeup?.brows).toEqual({ fill: 0, lift: 0 });
    expect(z.eyes?.sparkle).toBe(0);
    expect(z.hair?.amount).toBe(0);
    expect(z.paint?.[0]?.opacity).toBe(0);
    expect(z.color?.wild).toBe(0);
    expect(z.fx?.[0]?.amount).toBe(0);
    expect(z.reactions?.[0]?.fx?.amount).toBe(0);
  });

  it("keeps every built-in valid at 0, 0.5 and 1.5", () => {
    for (const l of BUILT_IN_LOOKS) {
      for (const a of [0, 0.5, 1.5]) {
        const r = validateLook(applyAmount(l, a));
        expect(r.ok, `${l.id} @ ${a}: ${r.ok ? "" : r.error}`).toBe(true);
      }
    }
  });
});
