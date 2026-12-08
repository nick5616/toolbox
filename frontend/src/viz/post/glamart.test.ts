import { describe, expect, it } from "vitest";
import { GLAM_PARAMS } from "./glamparams";
import "./glamframe";
import "./glamfx";
import "./glamstickers";
import { postDef } from "./registry";
import { lightSource } from "./glamfx";
import { faceGeometry } from "../../glam/face/anchors";
import { synthFace } from "../../glam/art/synthface";
import type { FxItem } from "../../glam/types";

describe("glam art passes", () => {
  it("are registered as passes with the shared glam params and a create function", () => {
    for (const t of ["glamstickers", "glamfx", "glamframe"] as const) {
      const d = postDef(t);
      expect(d, t).toBeDefined();
      expect(d?.kind).toBe("pass");
      expect(d?.params).toBe(GLAM_PARAMS);
      expect(typeof d?.create).toBe("function");
    }
  });
  it("declare the parts map where they read it (behind stickers, the sticker border)", () => {
    expect(postDef("glamstickers")?.needs).toEqual(["parts"]);
    expect(postDef("glamframe")?.needs).toEqual(["parts"]);
    expect(postDef("glamfx")?.needs).toBeUndefined();
  });
});

describe("light source", () => {
  const item = (emit: FxItem["emit"], seed = 0): FxItem => ({ kind: "lens-flare", emit, amount: 1, size: 1, speed: 1, seed });
  it("is seeded and in the photo (y up) when not tied to a face", () => {
    const a = lightSource(item("screen"), null, 7), b = lightSource(item("screen"), null, 7), c = lightSource(item("screen", 3), null, 7);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (const v of a) expect(v >= 0 && v <= 1).toBe(true);
  });
  it("follows the face for face emitters", () => {
    const g = faceGeometry(synthFace({ aspect: 0.75 }), 0.75);
    const head = lightSource(item("around-head"), g, 1), mouth = lightSource(item("mouth"), g, 1), eyes = lightSource(item("eyes"), g, 1);
    // y is up here: head above eyes above mouth
    expect(head[1]).toBeGreaterThan(eyes[1]);
    expect(eyes[1]).toBeGreaterThan(mouth[1]);
    expect(mouth[0]).toBeCloseTo(0.5, 2);
  });
});
