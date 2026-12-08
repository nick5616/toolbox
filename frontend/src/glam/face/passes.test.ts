import { describe, expect, it } from "vitest";
import { GLAMEYES_FS } from "@/viz/post/glameyes";
import { GLAMHAIR_FS } from "@/viz/post/glamhair";
import { GLAMMAKEUP_FS } from "@/viz/post/glammakeup";
import { GLAMPAINT_FS } from "@/viz/post/glampaint";
import { GLAMSHAPE_FS } from "@/viz/post/glamshape";
import { GLAMSKIN_FINAL } from "@/viz/post/glamskin";
import { GLAM_PARAMS } from "@/viz/post/glamparams";
import { postDef } from "@/viz/post/registry";
import type { FrameInput } from "@/viz/layers/registry";
import { payloadString } from "../payload";
import type { MakeupPayload, ShapePayload } from "../types";
import * as G from "./glsl";
import { aspectOf, amountOf, drawable, seedOf } from "./passKit";
import { syntheticFace } from "./testing";
import { buildWarps } from "./warp";

const frame = (params: Record<string, unknown>) => ({ params }) as unknown as FrameInput;
const TYPES = ["glamshape", "glamskin", "glamhair", "glammakeup", "glameyes", "glampaint"] as const;

describe("the six face passes", () => {
  it("are registered as passes with the shared glam params", () => {
    for (const t of TYPES) {
      const d = postDef(t);
      expect(d, t).toBeDefined();
      expect(d?.kind).toBe("pass");
      expect(Object.keys(d?.params ?? {})).toEqual(Object.keys(GLAM_PARAMS));
      expect(typeof d?.create).toBe("function");
    }
    expect(postDef("glamskin")?.needs).toEqual(["parts"]);
    expect(postDef("glamhair")?.needs).toEqual(["parts"]);
  });

  const sources: Record<string, string> = {
    shape: GLAMSHAPE_FS, skin: GLAMSKIN_FINAL, hair: GLAMHAIR_FS, makeup: GLAMMAKEUP_FS, eyes: GLAMEYES_FS, paint: GLAMPAINT_FS,
    oklab: G.GLSL_OKLAB, face: G.GLSL_FACE, atlas: G.GLSL_ATLAS, skinMath: G.GLSL_SKIN_MATH, hairMath: G.GLSL_HAIR_MATH,
    makeupMath: G.GLSL_MAKEUP_MATH, eyesMath: G.GLSL_EYES_MATH, paintMath: G.GLSL_PAINT_MATH,
  };
  it("shader sources are balanced and never call smoothstep with edge0 ≥ edge1 (undefined in GLSL)", () => {
    for (const [name, src] of Object.entries(sources)) {
      const count = (c: string) => src.split(c).length - 1;
      expect(count("{"), `${name} braces`).toBe(count("}"));
      expect(count("("), `${name} parens`).toBe(count(")"));
      for (const m of src.matchAll(/smoothstep\(\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,/g)) {
        expect(parseFloat(m[1] as string), `${name}: ${m[0]}`).toBeLessThan(parseFloat(m[2] as string));
      }
      expect(src, name).not.toMatch(/\bpow\(\s*\(?[a-z]\w*\s*-\s*\w+\)\s*\/\s*[0-9.]+\s*,/); // pow of a signed difference
    }
    for (const name of ["shape", "skin", "hair", "makeup", "eyes", "paint"]) expect(sources[name], name).toContain("void main()");
  });

  it("the GLSL twins define every function the reference maths has", () => {
    const need: Array<[string, string[]]> = [
      [G.GLSL_SKIN_MATH, ["glamSkinPixel"]],
      [G.GLSL_HAIR_MATH, ["glamHairLab", "glamHairU", "glamRootsWeight", "glamRainbow", "glamHairShine", "glamShineBand"]],
      [G.GLSL_MAKEUP_MATH, ["glamLipLab", "glamLipSpec", "glamBlushLab", "glamShadowWeight", "glamBrowWeight"]],
      [G.GLSL_EYES_MATH, ["glamIrisTint", "glamIrisSolid", "glamRingMix", "glamPupilKeep", "glamWhitesLab"]],
      [G.GLSL_PAINT_MATH, ["glamPaintMatte", "glamShimmerGlint", "glamGlitterFlake"]],
      [G.GLSL_OKLAB, ["toOk", "fromOk"]],
    ];
    for (const [src, fns] of need) for (const fn of fns) expect(src, fn).toContain(` ${fn}(`);
  });
});

describe("identity rules of the payload helpers", () => {
  const sf = syntheticFace();
  const make = (extra: Record<string, unknown> = {}) => payloadString({ v: 1, aspect: 1, faces: [sf.pass], ...extra } as never);

  it("\"{}\", bad JSON, no faces and amount 0 draw nothing", () => {
    expect(drawable(frame({ layer: "{}", amount: 1 }))).toBeNull();
    expect(drawable(frame({ layer: "not json", amount: 1 }))).toBeNull();
    expect(drawable(frame({ layer: payloadString({ v: 1, aspect: 1, faces: [] }), amount: 1 }))).toBeNull();
    expect(drawable(frame({ layer: make(), amount: 0 }))).toBeNull();
    expect(drawable(frame({ layer: make(), amount: 0.7 }))?.amount).toBe(0.7);
  });
  it("clamps the amount and guards the aspect", () => {
    expect(amountOf(frame({ amount: 3 }))).toBe(1.5);
    expect(amountOf(frame({ amount: -1 }))).toBe(0);
    expect(amountOf(frame({}))).toBe(1);
    expect(aspectOf({ v: 1, aspect: 0, faces: [] })).toBe(1);
    expect(aspectOf({ v: 1, aspect: 1.5, faces: [] })).toBe(1.5);
  });
  it("the typed payloads read back", () => {
    const ws = buildWarps(sf.face, { eyes: 0.5 }, 1, 0);
    const shape: ShapePayload = { v: 1, aspect: 1, faces: [sf.pass], warps: [ws], mirror: [null] };
    const got = drawable<ShapePayload>(frame({ layer: payloadString(shape), amount: 1 }));
    expect(got?.p.warps[0]?.length).toBe(ws.length);
    const mk: MakeupPayload = { v: 1, aspect: 1, faces: [sf.pass], makeup: { lips: { color: "#ff0000", finish: "gloss", amount: 1 } } };
    expect(drawable<MakeupPayload>(frame({ layer: payloadString(mk), amount: 1 }))?.p.makeup.lips?.finish).toBe("gloss");
  });
  it("seedOf is deterministic and in 0..1", () => {
    expect(seedOf(1, 2, 3)).toBe(seedOf(1, 2, 3));
    expect(seedOf(1, 2, 3)).not.toBe(seedOf(3, 2, 1));
    const s = seedOf(7);
    expect(s >= 0 && s < 1).toBe(true);
  });
});
