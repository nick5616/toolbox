import { describe, expect, it } from "vitest";
import { compileGlam, type CompileOptions } from "./compile";
import { CANONICAL_POSITIONS } from "./face/mesh";
import { BUILT_IN_LOOKS, builtInLook } from "./looks";
import { decodeF32, parsePayload } from "./payload";
import { shapeIndex } from "./track/moods";
import { MAX_STORED_EFFECTS } from "@/viz/edit/schema";
import {
  FACE_POINTS, GLAM_PASSES, type EyesPayload, type Face, type FaceData, type FramePayload, type FxPayload, type GlamLook, type Mood,
  type PassFace, type PayloadBase, type ShapePayload, type SkinPayload, type StickersPayload,
} from "./types";

/** A synthetic face: the canonical mesh projected into 0..1 (y down) around (cx, cy), `s` = photo width per cm. */
function makeFace(cx: number, cy: number, s: number, moods: Partial<Record<Mood, boolean>> = {}, aspect = 1.5): Face {
  const pts = new Float32Array(FACE_POINTS * 3);
  const n = CANONICAL_POSITIONS.length / 3;
  for (let i = 0; i < n; i++) {
    pts[i * 3] = cx + (CANONICAL_POSITIONS[i * 3] as number) * s;
    pts[i * 3 + 1] = cy - ((CANONICAL_POSITIONS[i * 3 + 1] as number) * s * aspect);
    pts[i * 3 + 2] = (CANONICAL_POSITIONS[i * 3 + 2] as number) * s;
  }
  const mid = (a: number, b: number, k: number) => ((pts[a * 3 + k] as number) + (pts[b * 3 + k] as number)) / 2;
  for (let k = 0; k < 3; k++) {
    for (let j = 468; j < 473; j++) pts[j * 3 + k] = mid(33, 133, k);
    for (let j = 473; j < 478; j++) pts[j * 3 + k] = mid(362, 263, k);
  }
  const pose = new Float32Array(16);
  [0, 5, 10, 15].forEach((i) => (pose[i] = 1));
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, pts[i * 3] as number);
    x1 = Math.max(x1, pts[i * 3] as number);
    y0 = Math.min(y0, pts[i * 3 + 1] as number);
    y1 = Math.max(y1, pts[i * 3 + 1] as number);
  }
  return { box: [x0, y0, x1 - x0, y1 - y0], score: 0.99, pts, shapes: new Float32Array(52), pose, moods };
}

function faceData(...faces: Face[]): FaceData {
  return { w: 1500, h: 1000, faces };
}
const ONE = faceData(makeFace(0.5, 0.5, 0.03));
const opts = (over: Partial<CompileOptions> = {}): CompileOptions => ({ seed: 0, pick: { mode: "all", ids: [] }, date: "2026-12-07", hasParts: true, ...over });
const L = (over: Partial<GlamLook>): GlamLook => ({ v: 1, id: "t", name: "T", collection: "mine", blurb: "", tags: [], ...over });
const payload = <T extends PayloadBase>(posts: { params: Record<string, unknown> }[], i: number): T => parsePayload<T>(posts[i]?.params.layer) as T;

/** A look with every layer. */
const EVERYTHING: GlamLook = L({
  skin: { smooth: 0.5, even: 0.5, glow: 0.5, keepTexture: 0.5, body: false },
  shape: { eyes: 0.4, mirror: "left" },
  makeup: {
    lips: { color: "#c2185b", finish: "gloss", amount: 0.8 },
    shadow: { colors: ["#8e24aa"], style: "wash", amount: 0.5, shimmer: 0.2 },
    brows: { fill: 0.4, lift: 0.3 },
    contour: { amount: 0.3 },
    highlight: { amount: 0.5 },
  },
  eyes: { iris: { color: "#40c4ff", style: "ring", amount: 0.9 }, sparkle: 0.5, brighten: 0.1 },
  hair: { color: "#f48fb1", style: "solid", amount: 0.8, shine: 0.3 },
  paint: [{ design: "freckles", colors: ["#ffd54f"], finish: "matte", opacity: 0.8 }],
  stickers: [{ art: "cat-ears", anchor: "head-top", scale: 1, motion: "none", behind: false }],
  color: { look: "teal-orange", wild: 0.5 },
  fx: [
    { kind: "sparkles", emit: "screen", amount: 0.5, size: 1, speed: 1 },
    { kind: "hearts", emit: "around-head", amount: 0.5, size: 1, speed: 1 },
  ],
  frame: { kind: "polaroid", text: "Taken {date}" },
  reactions: [{ when: "smile", fx: { kind: "hearts", emit: "mouth", amount: 0.5, size: 1, speed: 1 }, sticker: { art: "heart", anchor: "cheeks", scale: 0.5, motion: "none", behind: false } }],
});

describe("compileGlam", () => {
  it("makes nothing for an empty look, at Amount 0 and for a look with no layers", () => {
    expect(compileGlam(L({}), 1, ONE, opts())).toEqual({ posts: [], dropped: [] });
    expect(compileGlam(EVERYTHING, 0, ONE, opts())).toEqual({ posts: [], dropped: [] });
    expect(compileGlam(EVERYTHING, Number.NaN, ONE, opts())).toEqual({ posts: [], dropped: [] });
    expect(compileGlam(L({ skin: { smooth: 0.5, even: 0, glow: 0, keepTexture: 0.5, body: false } }), 0, ONE, opts()).posts).toEqual([]);
  });

  it("emits the passes in compile order, the colour look after paint", () => {
    const { posts, dropped } = compileGlam(EVERYTHING, 1, ONE, opts());
    expect(dropped).toEqual([]);
    const types = posts.map((p) => p.type);
    const glam = types.filter((t) => t.startsWith("glam"));
    expect(glam).toEqual([...GLAM_PASSES]);
    const iPaint = types.indexOf("glampaint");
    const iStickers = types.indexOf("glamstickers");
    const colour = types.map((t, i) => (t.startsWith("glam") ? -1 : i)).filter((i) => i >= 0);
    expect(colour.length).toBeGreaterThan(0);
    expect(colour.length).toBeLessThanOrEqual(4);
    for (const i of colour) {
      expect(i).toBeGreaterThan(iPaint);
      expect(i).toBeLessThan(iStickers);
    }
    expect(posts.length).toBeLessThanOrEqual(MAX_STORED_EFFECTS);
    for (const p of posts.filter((q) => q.type.startsWith("glam"))) {
      expect(p.enabled).toBe(true);
      expect(p.params.amount).toBe(1);
      expect(p.params.rate).toBe(1);
      expect(typeof p.params.layer).toBe("string");
    }
    expect(new Set(posts.map((p) => p.id)).size).toBe(posts.length);
  });

  it("is deterministic", () => {
    expect(compileGlam(EVERYTHING, 0.8, ONE, opts({ seed: 7 }))).toEqual(compileGlam(EVERYTHING, 0.8, ONE, opts({ seed: 7 })));
  });

  it("applies the Amount to the look, not to the passes", () => {
    const { posts } = compileGlam(EVERYTHING, 0.5, ONE, opts());
    const mk = payload<{ makeup: { lips: { amount: number } } } & PayloadBase>(posts, posts.findIndex((p) => p.type === "glammakeup"));
    expect(mk.makeup.lips.amount).toBeCloseTo(0.4);
    const sk = payload<SkinPayload>(posts, posts.findIndex((p) => p.type === "glamskin"));
    expect(sk.skin?.smooth).toBeCloseTo(0.25);
    expect(sk.contour).toBeCloseTo(0.15);
    expect(sk.highlight?.amount).toBeCloseTo(0.25);
  });

  it("only emits the layers the look has", () => {
    const { posts } = compileGlam(L({ makeup: { lips: { color: "#c2185b", finish: "matte", amount: 1 } } }), 1, ONE, opts());
    expect(posts.map((p) => p.type)).toEqual(["glammakeup"]);
    // brows.lift alone is a shape warp; contour/highlight alone are skin.
    expect(compileGlam(L({ makeup: { brows: { fill: 0, lift: 0.5 } } }), 1, ONE, opts()).posts.map((p) => p.type)).toEqual(["glamshape"]);
    expect(compileGlam(L({ makeup: { contour: { amount: 0.4 } } }), 1, ONE, opts()).posts.map((p) => p.type)).toEqual(["glamskin"]);
    // A shape layer of zeros reshapes nothing.
    expect(compileGlam(L({ shape: { eyes: 0, mirror: "off" } }), 1, ONE, opts()).posts).toEqual([]);
  });

  it("drops face layers, in words, when there is no face; screen fx, colour and frames still apply", () => {
    for (const faces of [null, faceData()]) {
      const { posts, dropped } = compileGlam(EVERYTHING, 1, faces, opts());
      expect(dropped.sort()).toEqual(["eyes", "face effects", "face paint", "hair", "makeup", "reactions", "reshaping", "skin", "stickers"]);
      const types = posts.map((p) => p.type);
      expect(types.filter((t) => t.startsWith("glam"))).toEqual(["glamfx", "glamframe"]);
      expect(types.length).toBeGreaterThan(2);
      const fx = payload<FxPayload>(posts, types.indexOf("glamfx"));
      expect(fx.fx).toHaveLength(1);
      expect(fx.fx[0]).toMatchObject({ face: -1, item: { kind: "sparkles" } });
      expect(fx.faces).toEqual([]);
    }
  });

  it("drops skin and hair when the photo has no parts map", () => {
    const { posts, dropped } = compileGlam(EVERYTHING, 1, ONE, opts({ hasParts: false }));
    expect(dropped.sort()).toEqual(["hair", "skin"]);
    const types = posts.map((p) => p.type);
    expect(types).not.toContain("glamskin");
    expect(types).not.toContain("glamhair");
    expect(types).toContain("glammakeup");
  });

  it("puts reaction items only on faces whose mood is on (readings and overrides)", () => {
    const smiling = makeFace(0.25, 0.5, 0.02, { smile: true });
    const plain = makeFace(0.75, 0.5, 0.02, { smile: false });
    const look = L({ reactions: EVERYTHING.reactions as NonNullable<GlamLook["reactions"]> });
    const { posts } = compileGlam(look, 1, faceData(smiling, plain), opts());
    expect(posts.map((p) => p.type)).toEqual(["glamstickers", "glamfx"]);
    const st = payload<StickersPayload>(posts, 0);
    expect(st.stickers.map((s) => s.face)).toEqual([0]);
    const fx = payload<FxPayload>(posts, 1);
    expect(fx.fx.map((f) => f.face)).toEqual([0]);

    // Nobody smiling: nothing to draw.
    expect(compileGlam(look, 1, faceData(plain), opts()).posts).toEqual([]);

    // The reading alone (a wide smile in the blendshapes) turns it on.
    const real = makeFace(0.5, 0.5, 0.03);
    real.shapes[shapeIndex("mouthSmileLeft")] = 0.9;
    real.shapes[shapeIndex("mouthSmileRight")] = 0.9;
    expect(compileGlam(look, 1, faceData(real), opts()).posts).toHaveLength(2);
    // An override beats the reading.
    real.moods = { smile: false };
    expect(compileGlam(look, 1, faceData(real), opts()).posts).toEqual([]);
  });

  it("tells the eyes pass which faces have closed eyes", () => {
    const closed = makeFace(0.3, 0.5, 0.02, { "eyes-closed": true });
    const open = makeFace(0.7, 0.5, 0.02);
    const look = L({ eyes: { iris: { color: "#40c4ff", style: "tint", amount: 1 }, sparkle: 0, brighten: 0 } });
    const { posts } = compileGlam(look, 1, faceData(closed, open), opts());
    expect(payload<EyesPayload>(posts, 0).closed).toEqual([true, false]);
  });

  it("limits face layers to the picked faces", () => {
    const fd = faceData(makeFace(0.2, 0.5, 0.015), makeFace(0.5, 0.5, 0.015), makeFace(0.8, 0.5, 0.015));
    const look = L({ stickers: [{ art: "heart", anchor: "face", scale: 1, motion: "none", behind: false }], fx: [{ kind: "hearts", emit: "around-head", amount: 0.5, size: 1, speed: 1 }] });
    const run = (pick: CompileOptions["pick"]) => {
      const { posts } = compileGlam(look, 1, fd, opts({ pick }));
      return { st: payload<StickersPayload>(posts, 0), fx: payload<FxPayload>(posts, 1) };
    };
    const all = run({ mode: "all", ids: [] });
    expect(all.st.faces.map((f) => f.n)).toEqual([0, 1, 2]);
    expect(all.st.stickers.map((s) => s.face)).toEqual([0, 1, 2]);
    expect(all.fx.fx).toHaveLength(3);
    expect(run({ mode: "largest", ids: [] }).st.faces.map((f) => f.n)).toEqual([0]);
    const two = run({ mode: "picked", ids: [2, 1, 9, 2] });
    expect(two.st.faces.map((f) => f.n)).toEqual([1, 2]);
    expect(two.st.stickers.map((s) => s.face)).toEqual([0, 1]);
    // Picking a face that isn't there is the same as no face.
    const none = compileGlam(look, 1, fd, opts({ pick: { mode: "picked", ids: [7] } }));
    expect(none.dropped.sort()).toEqual(["face effects", "stickers"]);
  });

  it("gives a mirror its midline, and the unwarped points to the shape pass", () => {
    const { posts } = compileGlam(L({ shape: { mirror: "right" } }), 1, ONE, opts());
    const sp = payload<ShapePayload>(posts, 0);
    expect(sp.mirror).toHaveLength(1);
    const m = sp.mirror[0];
    expect(m?.keep).toBe("right");
    expect(Math.hypot(...(m?.n as [number, number]))).toBeCloseTo(1, 4);
    expect(m?.n[0]).toBeGreaterThan(0.99); // the eye line is level
    expect(m?.p[0]).toBeCloseTo(0.5 * 1.5, 2);
    expect(sp.aspect).toBeCloseTo(1.5);
    expect(sp.warps).toEqual([[]]);
    const f = sp.faces[0] as PassFace;
    expect(decodeF32(f.pts)).toHaveLength(FACE_POINTS * 2);
    expect(f.n).toBe(0);
    expect(f.ipd).toBeGreaterThan(0.05);
    expect(f.box[2]).toBeGreaterThan(0.1);
    expect(Math.abs(f.yaw) + Math.abs(f.pitch) + Math.abs(f.roll)).toBeLessThan(0.01);
  });

  it("fills in the date and keeps the frame without faces", () => {
    const { posts } = compileGlam(L({ frame: { kind: "polaroid", text: "{date} / {date}" } }), 1, null, opts({ date: "2026-12-07" }));
    expect(posts.map((p) => p.type)).toEqual(["glamframe"]);
    const fp = payload<FramePayload>(posts, 0);
    expect(fp.text).toBe("2026-12-07 / 2026-12-07");
    expect(compileGlam(L({ frame: { kind: "polaroid", text: "On {date}" } }), 1, null, opts({ date: "" })).posts.length).toBe(1);
    const noText = compileGlam(L({ frame: { kind: "film-strip" } }), 1, null, opts());
    expect(payload<FramePayload>(noText.posts, 0).text).toBe("");
  });

  it("adds the call's seed to the look's own seeds", () => {
    const look = L({
      paint: [{ design: "freckles", colors: ["#ffffff"], finish: "matte", opacity: 1, seed: 5 }],
      fx: [{ kind: "sparkles", emit: "screen", amount: 1, size: 1, speed: 1 }],
    });
    const a = compileGlam(look, 1, ONE, opts({ seed: 0 })).posts;
    const b = compileGlam(look, 1, ONE, opts({ seed: 100 })).posts;
    expect(a).not.toEqual(b);
    expect(payload<{ paint: Array<{ seed: number }> } & PayloadBase>(b, 0).paint[0]?.seed).toBe(105);
  });

  it("fits six faces in every pass's 64 KiB, and the payloads parse back", () => {
    const six = faceData(...[0, 1, 2, 3, 4, 5].map((i) => makeFace(0.1 + i * 0.16, 0.5, 0.012)));
    const full = L({ ...EVERYTHING, shape: { eyes: 0.5, faceSlim: 0.3, mirror: "left", wobble: 0.4 } });
    const { posts, dropped } = compileGlam(full, 1, six, opts());
    expect(dropped).toEqual([]);
    expect(posts.length).toBeLessThanOrEqual(MAX_STORED_EFFECTS);
    for (const p of posts.filter((q) => q.type.startsWith("glam"))) {
      const layer = p.params.layer as string;
      expect(layer.length, p.type).toBeLessThan(64 * 1024);
      const parsed = parsePayload<PayloadBase>(layer);
      expect(parsed, p.type).not.toBeNull();
      expect(parsed?.v).toBe(1);
      if (p.type !== "glamframe") expect(parsed?.faces, p.type).toHaveLength(6);
      for (const f of parsed?.faces ?? []) expect(decodeF32(f.pts)).toHaveLength(FACE_POINTS * 2);
    }
  });

  it("compiles every built-in, with and without faces, within the effect cap", () => {
    const three = faceData(makeFace(0.2, 0.5, 0.012, { smile: true }), makeFace(0.5, 0.5, 0.012, { "mouth-open": true, wink: true }), makeFace(0.8, 0.5, 0.012));
    for (const look of BUILT_IN_LOOKS) {
      for (const [fd, hasParts] of [[three, true], [three, false], [null, false]] as const) {
        for (const a of [0.5, 1, 1.5]) {
          const { posts } = compileGlam(look, a, fd, opts({ hasParts }));
          expect(posts.length, `${look.id} ${a}`).toBeLessThanOrEqual(MAX_STORED_EFFECTS);
          for (const p of posts) if (p.type.startsWith("glam")) expect((p.params.layer as string).length, `${look.id} ${p.type}`).toBeLessThan(64 * 1024);
        }
      }
    }
    // The moods looks do something on a smiling, laughing, winking crowd.
    const smileHearts = compileGlam(builtInLook("smile-hearts") as GlamLook, 1, three, opts());
    expect(smileHearts.posts.map((p) => p.type)).toEqual(["glamskin", "glamfx"]);
    expect(payload<FxPayload>(smileHearts.posts, 1).fx.map((f) => f.face)).toEqual([0]);
  });
});
