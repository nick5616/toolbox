import { afterEach, describe, expect, it, vi } from "vitest";
import { cheeksIso, eyesIso, faceGeometry, headCentreIso, mouthIso, faceHeightIso, type FaceGeo } from "../face/anchors";
import { EMITTERS, FX_KINDS, LIGHT_FX, type FxItem, type StickerItem } from "../types";
import { ART_SIZE, atlasKey, atlasLayout, PAD, rasterizeStickerAtlas, TILE, tileUV, uniqueEntries } from "./atlas";
import { fakeContext } from "./fakeContext";
import { EMITTER_DENSITY, MAX_LIFE_SEC, MAX_SLOTS, PARTICLE_KINDS } from "./fx/kinds";
import { particlesFor, slotCount, type PlaceEnv } from "./fx/system";
import { PARTICLE_SHAPES } from "./fx";
import { layoutSticker, layoutStickerGeo } from "./stickerLayout";
import { synthFace, type SynthPose } from "./synthface";

const ASPECT = 0.75;
const geoOf = (p: SynthPose = {}): FaceGeo => faceGeometry(synthFace({ aspect: ASPECT, ...p }), ASPECT);
const sticker = (extra: Partial<StickerItem> = {}): StickerItem => ({ art: "cat-ears", anchor: "head-top", scale: 1, motion: "none", behind: false, ...extra });

describe("sticker layout", () => {
  it("puts head-top art above the face, as wide as the scale says, turned with the head", () => {
    const g = geoOf({ roll: 25 });
    const [s] = layoutStickerGeo(sticker({ scale: 1.2 }), g, 0);
    expect(s).toBeDefined();
    const sp = s as NonNullable<typeof s>;
    expect(sp.cy).toBeLessThan(g.pts[10 * 2 + 1] as number);
    expect(sp.halfW * 2).toBeCloseTo(g.faceWidth * 1.2, 3);
    expect((sp.rot * 180) / Math.PI).toBeGreaterThan(22);
    expect((sp.rot * 180) / Math.PI).toBeLessThan(28);
    expect(sp.alpha).toBe(1);
    expect(sp.mirror).toBe(false);
  });
  it("sits the art's anchorY on the anchor (ears by their bottom edge)", () => {
    const g = geoOf();
    const head = layoutStickerGeo(sticker({ art: "cat-ears" }), g, 0)[0] as { cy: number; halfW: number };
    const star = layoutStickerGeo(sticker({ art: "star", anchor: "head-top" }), g, 0)[0] as { cy: number };
    // ears have anchorY 0.9 (their centre is above the anchor); a star has 0.5 (its centre is the anchor)
    expect(head.cy).toBeLessThan(star.cy);
  });
  it("places a pair-art sticker once, and ordinary art on a paired anchor twice (mirrored)", () => {
    const g = geoOf();
    const glasses = layoutStickerGeo(sticker({ art: "sunglasses-round", anchor: "eyes" }), g, 0);
    expect(glasses).toHaveLength(1);
    expect((glasses[0] as { cx: number }).cx).toBeCloseTo(0.5, 2);
    const blush = layoutStickerGeo(sticker({ art: "blush-sticker", anchor: "cheeks", scale: 0.3 }), g, 0);
    expect(blush).toHaveLength(2);
    expect((blush[0] as { cx: number }).cx).toBeLessThan((blush[1] as { cx: number }).cx);
    expect((blush[0] as { mirror: boolean }).mirror).toBe(false);
    expect((blush[1] as { mirror: boolean }).mirror).toBe(true);
  });
  it("moves by the offset in face units along the head's axes", () => {
    const g = geoOf();
    const a = layoutStickerGeo(sticker({ art: "heart", anchor: "nose", scale: 0.3 }), g, 0)[0] as { cx: number; cy: number };
    const b = layoutStickerGeo(sticker({ art: "heart", anchor: "nose", scale: 0.3, offset: [2, 1] }), g, 0)[0] as { cx: number; cy: number };
    expect(b.cx - a.cx).toBeCloseTo(2 * g.ipd, 3);
    expect(b.cy - a.cy).toBeCloseTo(1 * g.ipd * ASPECT, 3);
    const roll = geoOf({ roll: 90 });
    const c = layoutStickerGeo(sticker({ art: "heart", anchor: "nose", scale: 0.3 }), roll, 0)[0] as { cx: number; cy: number };
    const d = layoutStickerGeo(sticker({ art: "heart", anchor: "nose", scale: 0.3, offset: [2, 0] }), roll, 0)[0] as { cx: number; cy: number };
    // rolled 90° clockwise, the head's right points down the picture
    expect(d.cy - c.cy).toBeGreaterThan(0.1);
    expect(Math.abs(d.cx - c.cx)).toBeLessThan(0.02);
  });
  it("squashes a turned head's sprites and drops a side that turned away", () => {
    const front = layoutStickerGeo(sticker({ art: "heart", anchor: "face" }), geoOf(), 0)[0] as { halfW: number; halfH: number };
    const turned = layoutStickerGeo(sticker({ art: "heart", anchor: "face" }), geoOf({ yaw: 45 }), 0)[0] as { halfW: number; halfH: number };
    expect(turned.halfW / turned.halfH).toBeLessThan(front.halfW / front.halfH);
    const away = layoutStickerGeo(sticker({ art: "blush-sticker", anchor: "cheeks" }), geoOf({ yaw: 85 }), 0);
    expect(away).toHaveLength(1);
    expect((away[0] as { mirror: boolean }).mirror).toBe(false);
  });
  it("motion is exactly zero at time 0 and moves later", () => {
    const g = geoOf();
    const base = layoutStickerGeo(sticker({ motion: "none" }), g, 0)[0];
    for (const m of ["bob", "wiggle", "spin", "pulse", "float"] as const) {
      expect(layoutStickerGeo(sticker({ motion: m }), g, 0)[0], m).toEqual(base);
      expect(layoutStickerGeo(sticker({ motion: m }), g, 0.37)[0], m).not.toEqual(base);
    }
    // a function of time only: same inputs, same sprites
    expect(layoutStickerGeo(sticker({ motion: "bob" }), g, 1.25)).toEqual(layoutStickerGeo(sticker({ motion: "bob" }), g, 1.25));
  });
  it("returns nothing for unknown art, and works from a PassFace", () => {
    expect(layoutStickerGeo(sticker({ art: "no-such-art" }), geoOf(), 0)).toEqual([]);
    expect(layoutSticker(sticker(), synthFace({ aspect: ASPECT }), ASPECT, 0)).toHaveLength(1);
  });
});

// ---- particles ----

const itemOf = (kind: FxItem["kind"], emit: FxItem["emit"], extra: Partial<FxItem> = {}): FxItem => ({ kind, emit, amount: 1, size: 1, speed: 1, ...extra });
const envOf = (geo: FaceGeo | null, extra: Partial<PlaceEnv> = {}): PlaceEnv => ({ aspect: ASPECT, seed: 7, geo, faceN: 0, itemIndex: 0, ...extra });
const PARTICLE_FX = FX_KINDS.filter((k) => !LIGHT_FX.has(k));

describe("particle kinds", () => {
  it("cover every particle fx kind, with lives of at most 8 seconds", () => {
    expect(Object.keys(PARTICLE_KINDS).sort()).toEqual([...PARTICLE_FX].sort());
    expect(MAX_LIFE_SEC).toBe(8);
    for (const [k, c] of Object.entries(PARTICLE_KINDS)) {
      expect(c.life[0], k).toBeGreaterThan(0);
      expect(c.life[1], k).toBeLessThanOrEqual(8);
      expect(c.life[0], k).toBeLessThanOrEqual(c.life[1]);
      expect(c.size[0], k).toBeLessThanOrEqual(c.size[1]);
      expect(c.shapes.length, k).toBeGreaterThan(0);
      for (const s of c.shapes) expect(PARTICLE_SHAPES.some((p) => p.id === s), `${k} uses ${s}`).toBe(true);
      if (!c.rainbow) expect(c.palette.length, k).toBeGreaterThan(0);
      for (const col of c.palette) expect(col).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it("slot counts follow amount and emitter, capped", () => {
    expect(slotCount(itemOf("sparkles", "screen"))).toBe(PARTICLE_KINDS.sparkles?.count);
    expect(slotCount(itemOf("sparkles", "screen", { amount: 0 }))).toBe(0);
    expect(slotCount(itemOf("sparkles", "screen", { amount: 0.5 }))).toBe(Math.round((PARTICLE_KINDS.sparkles?.count ?? 0) * 0.5));
    expect(slotCount(itemOf("glitter-dust", "highlights", { amount: 1 }))).toBeLessThanOrEqual(MAX_SLOTS);
    expect(slotCount(itemOf("light-leak", "screen"))).toBe(0);
    expect(EMITTER_DENSITY.screen).toBe(1);
  });
});

describe("particle placement", () => {
  const g = geoOf();
  const env = envOf(g);

  it("is deterministic: the same item, seed and time give the same particles", () => {
    for (const kind of PARTICLE_FX) {
      const item = itemOf(kind, "screen");
      expect(particlesFor(item, envOf(null), 1.3), kind).toEqual(particlesFor(item, envOf(null), 1.3));
    }
    // and no hidden state: asking for other times in between changes nothing
    const item = itemOf("hearts", "mouth");
    const a = particlesFor(item, env, 2.2);
    particlesFor(item, env, 9);
    particlesFor(item, env, 0.1);
    expect(particlesFor(item, env, 2.2)).toEqual(a);
  });
  it("is seeded: a different item seed, look seed, face or item index gives different positions", () => {
    const item = itemOf("sparkles", "screen");
    const base = particlesFor(item, envOf(null), 0);
    const pos = (ps: ReturnType<typeof particlesFor>) => JSON.stringify(ps.map((p) => [p.x, p.y]));
    expect(pos(particlesFor({ ...item, seed: 5 }, envOf(null), 0))).not.toBe(pos(base));
    expect(pos(particlesFor(item, envOf(null, { seed: 8 }), 0))).not.toBe(pos(base));
    expect(pos(particlesFor(item, envOf(null, { faceN: 1 }), 0))).not.toBe(pos(base));
    expect(pos(particlesFor(item, envOf(null, { itemIndex: 3 }), 0))).not.toBe(pos(base));
    expect(pos(particlesFor(item, envOf(null), 0))).toBe(pos(base));
  });
  it("shows a pretty frozen moment at time 0 for every kind and emitter", () => {
    for (const kind of PARTICLE_FX) {
      for (const emit of EMITTERS) {
        const ps = particlesFor(itemOf(kind, emit), env, 0);
        expect(ps.length, `${kind} from ${emit}`).toBeGreaterThan(0);
        for (const p of ps) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.size) && Number.isFinite(p.rot), `${kind} ${emit}`).toBe(true);
          expect(p.size).toBeGreaterThan(0);
          expect(p.a).toBeGreaterThan(0);
          expect(p.a).toBeLessThanOrEqual(1);
          expect(p.shape).toBeGreaterThanOrEqual(0);
          expect(p.shape).toBeLessThan(PARTICLE_SHAPES.length);
          for (const c of [p.r, p.g, p.b]) expect(c >= 0 && c <= 1).toBe(true);
        }
      }
    }
  });
  it("lets slots age: particles move over time, and a slot starts a new life after at most 8 seconds", () => {
    const item = itemOf("hearts", "screen");
    const t0 = particlesFor(item, envOf(null), 0), t1 = particlesFor(item, envOf(null), 1);
    expect(JSON.stringify(t0)).not.toBe(JSON.stringify(t1));
    // after a full life (8 s ≥ every life) every slot is in a new cycle: nothing equals what was there at 0
    const t8 = particlesFor(item, envOf(null), 8);
    const key = (p: { x: number; y: number }) => `${p.x.toFixed(5)},${p.y.toFixed(5)}`;
    const at0 = new Set(t0.map(key));
    for (const p of t8) expect(at0.has(key(p))).toBe(false);
    // but the system is stateless: 8 s on from the same state is just another time
    expect(particlesFor(item, envOf(null), 16)).toEqual(particlesFor(item, envOf(null), 16));
  });
  it("speed 0 freezes the motion, and amount 0 or an unknown kind or a missing face draws nothing", () => {
    const frozen = itemOf("snow", "screen", { speed: 0 });
    expect(particlesFor(frozen, envOf(null), 5)).toEqual(particlesFor(frozen, envOf(null), 0));
    expect(particlesFor(itemOf("snow", "screen", { amount: 0 }), envOf(null), 0)).toEqual([]);
    expect(particlesFor(itemOf("flash", "screen"), envOf(null), 0)).toEqual([]);
    expect(particlesFor(itemOf("sparkles", "mouth"), envOf(null), 0)).toEqual([]);
    expect(particlesFor(itemOf("sparkles", "around-head"), envOf(null), 0)).toEqual([]);
    expect(particlesFor(itemOf("sparkles", "screen"), envOf(null), 0).length).toBeGreaterThan(0);
  });
  it("uses the item's colours when given, and the kind's palette otherwise", () => {
    const red = particlesFor(itemOf("hearts", "screen", { colors: ["#ff0000"] }), envOf(null), 0);
    for (const p of red) {
      expect(p.r).toBeCloseTo(1, 3);
      expect(p.g).toBeCloseTo(0, 3);
    }
    const sizes = particlesFor(itemOf("hearts", "screen", { size: 1 }), envOf(null), 0).map((p) => p.size);
    const big = particlesFor(itemOf("hearts", "screen", { size: 2 }), envOf(null), 0).map((p) => p.size);
    expect(big[0]).toBeCloseTo((sizes[0] as number) * 2, 6);
  });
  it("marks only highlight particles for gating by the photo's brightness", () => {
    for (const p of particlesFor(itemOf("sparkles", "highlights"), env, 0)) expect(p.gate).toBe(1);
    for (const p of particlesFor(itemOf("sparkles", "screen"), env, 0)) expect(p.gate).toBe(0);
  });
  it("rings the head, fans out of the mouth along the face's forward direction, and starts at the eyes and cheeks", () => {
    const c = headCentreIso(g), fh = faceHeightIso(g);
    for (const p of particlesFor(itemOf("sparkles", "around-head"), env, 0)) {
      expect(Math.hypot(p.x * ASPECT - c[0], p.y - c[1])).toBeGreaterThan(0.3 * fh);
    }
    const m = mouthIso(g);
    // a face turned to image right sends mouth hearts to the right; a frontal one sends them up
    const turned = geoOf({ yaw: 50 });
    const mt = mouthIso(turned);
    const right = particlesFor(itemOf("hearts", "mouth"), envOf(turned), 0);
    expect(right.reduce((s, p) => s + p.x * ASPECT - mt[0], 0) / right.length).toBeGreaterThan(0);
    const up = particlesFor(itemOf("hearts", "mouth"), env, 0);
    expect(up.reduce((s, p) => s + p.y - m[1], 0) / up.length).toBeLessThan(0);
    const [ca, cb] = cheeksIso(g);
    for (const p of particlesFor(itemOf("sparkles", "cheeks"), env, 0)) {
      const d = Math.min(Math.hypot(p.x * ASPECT - ca[0], p.y - ca[1]), Math.hypot(p.x * ASPECT - cb[0], p.y - cb[1]));
      expect(d).toBeLessThan(0.3 * g.faceWidth * ASPECT * 2);
    }
  });
  it("starts lasers' beams at the eyes and sends them outwards", () => {
    const [ea, eb] = eyesIso(g);
    const beams = particlesFor(itemOf("lasers", "eyes", { amount: 1 }), env, 0);
    expect(beams.length).toBeGreaterThan(0);
    for (const b of beams) {
      const half = b.size * b.sx * ASPECT;
      const ox = b.x * ASPECT - Math.cos(b.rot) * half, oy = b.y - Math.sin(b.rot) * half;
      const d = Math.min(Math.hypot(ox - ea[0], oy - ea[1]), Math.hypot(ox - eb[0], oy - eb[1]));
      expect(d).toBeLessThan(0.03);
      expect(Math.sin(b.rot)).toBeGreaterThan(0); // down the picture
    }
    const dirs = beams.map((b) => Math.cos(b.rot));
    expect(Math.min(...dirs)).toBeLessThan(0);
    expect(Math.max(...dirs)).toBeGreaterThan(0);
  });
  it("culls particles far outside the photo", () => {
    for (const kind of PARTICLE_FX) {
      for (const p of particlesFor(itemOf(kind, "screen"), envOf(null), 3.3)) {
        if (kind === "lasers") continue;
        expect(p.x).toBeGreaterThanOrEqual(-0.3);
        expect(p.x).toBeLessThanOrEqual(1.3);
        expect(p.y).toBeGreaterThanOrEqual(-0.3);
        expect(p.y).toBeLessThanOrEqual(1.3);
      }
    }
  });
});

// ---- atlas ----

describe("sticker atlas", () => {
  it("lays tiles out in a grid at most 2048 wide", () => {
    expect(atlasLayout(1)).toMatchObject({ cols: 1, rows: 1, width: TILE, height: TILE });
    expect(atlasLayout(4)).toMatchObject({ cols: 4, rows: 1, width: 2048, height: TILE });
    expect(atlasLayout(5)).toMatchObject({ cols: 4, rows: 2, height: 2 * TILE });
    expect(atlasLayout(8)).toMatchObject({ cols: 4, rows: 2 });
    expect(atlasLayout(0).count).toBe(1);
  });
  it("gives every tile its own rectangle inside 0..1", () => {
    const l = atlasLayout(7);
    const seen = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const [u0, v0, u1, v1] = tileUV(l, i);
      expect(u0).toBeGreaterThanOrEqual(0);
      expect(v0).toBeGreaterThanOrEqual(0);
      expect(u1).toBeLessThanOrEqual(1);
      expect(v1).toBeLessThanOrEqual(1);
      expect(u1 - u0).toBeCloseTo(TILE / l.width, 6);
      expect(v1 - v0).toBeCloseTo(TILE / l.height, 6);
      seen.add(`${u0},${v0}`);
    }
    expect(seen.size).toBe(7);
    expect(tileUV(l, 0)).toEqual([0, 0, 0.25, 0.5]);
    expect(tileUV(l, 5)).toEqual([0.25, 0.5, 0.5, 1]);
  });
  it("pads the art inside its tile", () => {
    expect(ART_SIZE).toBe(TILE - 2 * PAD);
    expect(PAD).toBeGreaterThan(0);
  });
  it("shares tiles between the same art in the same colours", () => {
    const list = [
      { id: "heart", colors: ["#ff0000"] }, { id: "star", colors: [] }, { id: "heart", colors: ["#ff0000"] }, { id: "heart", colors: ["#00ff00"] },
    ];
    const u = uniqueEntries(list);
    expect(u.entries).toHaveLength(3);
    expect(u.index).toEqual([0, 1, 0, 2]);
    expect(atlasKey(list[0] as { id: string; colors: string[] })).not.toBe(atlasKey(list[3] as { id: string; colors: string[] }));
  });

  const orig = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
  afterEach(() => {
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = orig;
    vi.restoreAllMocks();
  });
  it("rasterises every entry into its tile with the art's own size", () => {
    const f = fakeContext();
    const made: Array<{ w: number; h: number }> = [];
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = class {
      constructor(public width: number, public height: number) {
        made.push({ w: width, h: height });
      }
      getContext() {
        return f.ctx;
      }
    };
    const entries = [{ id: "heart", colors: [] }, { id: "cat-ears", colors: ["#112233"] }, { id: "missing", colors: [] }];
    const r = rasterizeStickerAtlas(entries, 3);
    expect(made).toEqual([{ w: 1536, h: TILE }]);
    expect(r.layout.count).toBe(3);
    expect(f.calls.get("translate") ?? 0).toBeGreaterThanOrEqual(2); // the missing art leaves an empty tile
    expect(f.calls.get("clip")).toBe(2);
  });
});
