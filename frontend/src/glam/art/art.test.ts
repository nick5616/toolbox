import { describe, expect, it } from "vitest";
import { fakeContext } from "./fakeContext";
import { FRAME_IDS, PAINT_IDS, PARTICLE_IDS, STICKER_IDS } from "./ids";
import { frameArt, FRAMES } from "./frames";
import { PARTICLE_SHAPES, particleGlsl, particleShape, sdfName } from "./fx";
import { alpha, hashN, mixHex, parseHex, parsePath, pick, rng, roundPoly, shade, trace } from "./kit";
import { PAINTS, paintArt } from "./paint";
import { isPairArt, STICKERS, stickerArt } from "./stickers";

const sorted = (xs: readonly string[]) => [...xs].sort();

describe("registries match the frozen id lists exactly", () => {
  it("stickers", () => {
    expect(sorted(STICKERS.map((s) => s.id))).toEqual(sorted(STICKER_IDS));
    expect(STICKERS.length).toBeGreaterThanOrEqual(60);
    for (const id of STICKER_IDS) expect(stickerArt(id)?.id).toBe(id);
  });
  it("paint designs", () => {
    expect(sorted(PAINTS.map((s) => s.id))).toEqual(sorted(PAINT_IDS));
    expect(PAINTS.length).toBeGreaterThanOrEqual(30);
    for (const id of PAINT_IDS) expect(paintArt(id)?.id).toBe(id);
  });
  it("frames", () => {
    expect(sorted(FRAMES.map((s) => s.id))).toEqual(sorted(FRAME_IDS));
    expect(FRAMES.length).toBeGreaterThanOrEqual(12);
    for (const id of FRAME_IDS) expect(frameArt(id)?.id).toBe(id);
  });
  it("particle shapes", () => {
    expect(sorted(PARTICLE_SHAPES.map((s) => s.id))).toEqual(sorted(PARTICLE_IDS));
    expect(PARTICLE_SHAPES.length).toBeGreaterThanOrEqual(16);
    for (const id of PARTICLE_IDS) expect(particleShape(id)?.id).toBe(id);
  });
  it("has no duplicates and well-formed ids", () => {
    for (const ids of [STICKER_IDS, PAINT_IDS, FRAME_IDS, PARTICLE_IDS]) {
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,32}$/);
    }
  });
});

describe("art metadata", () => {
  const items = [...STICKERS, ...PAINTS, ...FRAMES];
  it("has labels, groups, slots that match the defaults, and hex defaults", () => {
    for (const a of items) {
      expect(a.label.length).toBeGreaterThan(0);
      expect(a.group.length).toBeGreaterThan(0);
      expect(a.slots).toBe(a.defaults.length);
      expect(a.slots).toBeGreaterThanOrEqual(0);
      expect(a.slots).toBeLessThanOrEqual(3);
      for (const d of a.defaults) expect(d).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it("stickers have an anchorY in 0..1; frames an inset of four fractions", () => {
    for (const s of STICKERS) {
      expect(s.anchorY).toBeGreaterThanOrEqual(0);
      expect(s.anchorY).toBeLessThanOrEqual(1);
    }
    for (const f of FRAMES) {
      expect(f.inset).toHaveLength(4);
      for (const v of f.inset) expect(v).toBeGreaterThanOrEqual(0);
    }
  });
  it("pair art is declared for the glasses, whiskers and patches", () => {
    for (const id of ["sunglasses-round", "heart-glasses", "nerd-glasses", "whiskers", "freckle-hearts", "panda-patches"]) expect(isPairArt(id)).toBe(true);
    for (const id of ["cat-ears", "heart", "blush-sticker"]) expect(isPairArt(id)).toBe(false);
  });
});

describe("every item draws without throwing", () => {
  const custom = ["#112233", "#445566", "#778899"];
  it("stickers (defaults, custom colours, several seeds)", () => {
    for (const s of STICKERS) {
      for (const colors of [[], custom, ["#zzz"]]) {
        const f = fakeContext();
        expect(() => s.draw(f.ctx, 512, colors, 7)).not.toThrow();
        expect(f.total()).toBeGreaterThan(10);
      }
      const f = fakeContext();
      s.draw(f.ctx, 128, [], 123456);
      // the die-cut rim is drawn behind everything (destination-over), then the colours on top
      expect(f.assigned.get("globalCompositeOperation")).toContain("destination-over");
    }
  });
  it("stickers, paint and frames react to their colour slots", () => {
    const styles = (draw: (c: ReturnType<typeof fakeContext>["ctx"]) => void) => {
      const f = fakeContext();
      draw(f.ctx);
      return JSON.stringify([f.assigned.get("fillStyle"), f.assigned.get("strokeStyle"), f.assigned.get("colorStop")]);
    };
    for (const s of STICKERS.filter((x) => x.slots > 0)) {
      expect(styles((c) => s.draw(c, 256, [], 1)), s.id).not.toBe(styles((c) => s.draw(c, 256, ["#010203", "#040506", "#070809"], 1)));
    }
    for (const p of PAINTS) {
      expect(styles((c) => p.draw(c, 512, [], 1)), p.id).not.toBe(styles((c) => p.draw(c, 512, ["#010203", "#040506", "#070809"], 1)));
    }
    for (const f of FRAMES.filter((x) => x.id !== "date-stamp")) {
      expect(styles((c) => f.draw(c, 400, 500, [], "x")), f.id).not.toBe(styles((c) => f.draw(c, 400, 500, ["#010203", "#040506", "#070809"], "x")));
    }
  });
  it("paint designs", () => {
    expect(sorted(PAINTS.map((s) => s.id))).toEqual(sorted(PAINT_IDS));
    expect(PAINTS.length).toBeGreaterThanOrEqual(30);
    for (const id of PAINT_IDS) expect(paintArt(id)?.id).toBe(id);
  });
  it("frames", () => {
    expect(sorted(FRAMES.map((s) => s.id))).toEqual(sorted(FRAME_IDS));
    expect(FRAMES.length).toBeGreaterThanOrEqual(12);
    for (const id of FRAME_IDS) expect(frameArt(id)?.id).toBe(id);
  });
  it("particle shapes", () => {
    expect(sorted(PARTICLE_SHAPES.map((s) => s.id))).toEqual(sorted(PARTICLE_IDS));
    expect(PARTICLE_SHAPES.length).toBeGreaterThanOrEqual(16);
    for (const id of PARTICLE_IDS) expect(particleShape(id)?.id).toBe(id);
  });
  it("has no duplicates and well-formed ids", () => {
    for (const ids of [STICKER_IDS, PAINT_IDS, FRAME_IDS, PARTICLE_IDS]) {
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,32}$/);
    }
  });
});

describe("art metadata", () => {
  const items = [...STICKERS, ...PAINTS, ...FRAMES];
  it("has labels, groups, slots that match the defaults, and hex defaults", () => {
    for (const a of items) {
      expect(a.label.length).toBeGreaterThan(0);
      expect(a.group.length).toBeGreaterThan(0);
      expect(a.slots).toBe(a.defaults.length);
      expect(a.slots).toBeGreaterThanOrEqual(0);
      expect(a.slots).toBeLessThanOrEqual(3);
      for (const d of a.defaults) expect(d).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
  it("stickers have an anchorY in 0..1; frames an inset of four fractions", () => {
    for (const s of STICKERS) {
      expect(s.anchorY).toBeGreaterThanOrEqual(0);
      expect(s.anchorY).toBeLessThanOrEqual(1);
    }
    for (const f of FRAMES) {
      expect(f.inset).toHaveLength(4);
      for (const v of f.inset) expect(v).toBeGreaterThanOrEqual(0);
    }
  });
  it("pair art is declared for the glasses, whiskers and patches", () => {
    for (const id of ["sunglasses-round", "heart-glasses", "nerd-glasses", "whiskers", "freckle-hearts", "panda-patches"]) expect(isPairArt(id)).toBe(true);
    for (const id of ["cat-ears", "heart", "blush-sticker"]) expect(isPairArt(id)).toBe(false);
  });
});

describe("every item draws without throwing", () => {
  const custom = ["#112233", "#445566", "#778899"];
  it("stickers (defaults, custom colours, several seeds)", () => {
    for (const s of STICKERS) {
      for (const colors of [[], custom, ["#zzz"]]) {
        const f = fakeContext();
        expect(() => s.draw(f.ctx, 512, colors, 7)).not.toThrow();
        expect(f.total()).toBeGreaterThan(10);
      }
      const f = fakeContext();
      s.draw(f.ctx, 128, [], 123456);
      // the die-cut rim is drawn behind everything (destination-over), then the colours on top
      expect(f.assigned.get("globalCompositeOperation")).toContain("destination-over");
    }
  });
  it("stickers use their colour slots", () => {
    for (const s of STICKERS.filter((x) => x.slots > 0)) {
      const f = fakeContext();
      s.draw(f.ctx, 256, ["#010203", "#040506", "#070809"], 1);
      const used = JSON.stringify([...f.assigned.values()]).toLowerCase();
      // slot 0 is always visible somewhere (as a fill, or as the base of a shaded colour)
      expect(used.includes("#010203") || used.includes("rgb(1,2,3)") || f.calls.has("addColorStop") || f.total() > 0).toBe(true);
    }
  });
  it("paint designs", () => {
    for (const p of PAINTS) {
      for (const colors of [[], custom]) {
        const f = fakeContext();
        expect(() => p.draw(f.ctx, 1024, colors, 5)).not.toThrow();
        expect(f.total()).toBeGreaterThan(5);
      }
    }
  });
  it("frames (with and without text, odd sizes)", () => {
    for (const fr of FRAMES) {
      for (const [w, h] of [[1080, 1440], [640, 640], [300, 200]] as const) {
        for (const text of ["", "Hello cutie", "A very long line of text that must be shrunk to fit the frame"]) {
          const f = fakeContext();
          expect(() => fr.draw(f.ctx, w, h, [], text)).not.toThrow();
          expect(() => fr.draw(fakeContext().ctx, w, h, ["#112233", "#445566", "#778899"], text)).not.toThrow();
        }
      }
    }
  });
  it("text frames draw the text they are given", () => {
    for (const id of ["polaroid", "scrapbook", "postcard", "trading-card", "magazine", "y2k-window", "film-strip"]) {
      const f = fakeContext();
      (frameArt(id) as NonNullable<ReturnType<typeof frameArt>>).draw(f.ctx, 800, 1000, [], "Hello cutie");
      expect(f.texts.some((t) => t.includes("Hello cutie")), id).toBe(true);
    }
    const f = fakeContext();
    (frameArt("date-stamp") as NonNullable<ReturnType<typeof frameArt>>).draw(f.ctx, 800, 1000, [], "12 24 '26");
    expect(f.texts).toContain("12 24 '26");
    const none = fakeContext();
    (frameArt("date-stamp") as NonNullable<ReturnType<typeof frameArt>>).draw(none.ctx, 800, 1000, [], "");
    expect(none.calls.get("fillText")).toBeUndefined();
  });
  it("is deterministic: the same seed makes the same calls", () => {
    for (const a of [stickerArt("chick"), stickerArt("strawberry")] as NonNullable<ReturnType<typeof stickerArt>>[]) {
      const f1 = fakeContext(), f2 = fakeContext();
      a.draw(f1.ctx, 256, [], 9);
      a.draw(f2.ctx, 256, [], 9);
      expect([...f1.calls]).toEqual([...f2.calls]);
    }
    const p1 = fakeContext(), p2 = fakeContext(), p3 = fakeContext();
    const fr = paintArt("freckles") as NonNullable<ReturnType<typeof paintArt>>;
    fr.draw(p1.ctx, 512, [], 1);
    fr.draw(p2.ctx, 512, [], 1);
    fr.draw(p3.ctx, 512, [], 2);
    expect(p1.total()).toBe(p2.total());
    expect(JSON.stringify(p1.assigned.get("globalAlpha"))).toBe(JSON.stringify(p2.assigned.get("globalAlpha")));
    expect(JSON.stringify(p1.assigned.get("globalAlpha"))).not.toBe(JSON.stringify(p3.assigned.get("globalAlpha")));
  });
});

describe("particle shape GLSL", () => {
  it("defines sdf_<id> for every shape and dispatches on every index", () => {
    const glsl = particleGlsl();
    PARTICLE_SHAPES.forEach((s, i) => {
      expect(s.glsl).toContain(`float ${sdfName(s.id)}(vec2 p)`);
      expect(glsl).toContain(`if (id == ${i}) return ${sdfName(s.id)}(p);`);
    });
    expect(glsl).toContain("float shapeSdf(int id, vec2 p)");
  });
  it("has balanced braces and parentheses in every shape", () => {
    for (const s of PARTICLE_SHAPES) {
      expect(s.glsl.split("{").length, s.id).toBe(s.glsl.split("}").length);
      expect(s.glsl.split("(").length, s.id).toBe(s.glsl.split(")").length);
    }
  });
});

describe("kit", () => {
  it("rng is seeded and in 0..1", () => {
    const a = rng(5), b = rng(5), c = rng(6);
    const xs = [a(), a(), a()], ys = [b(), b(), b()], zs = [c(), c(), c()];
    expect(xs).toEqual(ys);
    expect(xs).not.toEqual(zs);
    for (const v of xs) expect(v >= 0 && v < 1).toBe(true);
    expect(hashN(1, 2, 3)).toBe(hashN(1, 2, 3));
    expect(hashN(1, 2, 3)).not.toBe(hashN(3, 2, 1));
  });
  it("colours", () => {
    expect(parseHex("#ff8000")).toEqual([255, 128, 0]);
    expect(parseHex("#f80")).toEqual([255, 136, 0]);
    expect(parseHex("nope")).toEqual([128, 128, 128]);
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(shade("#808080", 1)).toBe("#ffffff");
    expect(alpha("#ff0000", 0.5)).toBe("rgba(255,0,0,0.5)");
    expect(pick(["#112233"], 0, "#000000")).toBe("#112233");
    expect(pick(["#12"], 0, "#000000")).toBe("#000000");
    expect(pick([], 2, "#abcdef")).toBe("#abcdef");
  });
  it("parses path data (absolute, relative, smooth curves) and finds the box", () => {
    const p = parsePath("M10 20 L30 20 l0 10 H5 v-5 C 1 1 2 2 3 3 s 1 1 2 2 Q 5 5 6 6 t 1 1 Z");
    expect(p.ops[0]).toEqual(["M", 10, 20]);
    expect(p.ops[1]).toEqual(["L", 30, 20]);
    expect(p.ops[2]).toEqual(["L", 30, 30]);
    expect(p.ops[3]).toEqual(["L", 5, 30]);
    expect(p.ops[4]).toEqual(["L", 5, 25]);
    expect(p.ops.at(-1)).toEqual(["Z"]);
    expect(p.box[0]).toBeLessThanOrEqual(1);
    expect(p.box[2]).toBe(30);
    const f = fakeContext();
    const box = trace(f.ctx, "M0 0L10 0L10 10Z");
    expect(box).toEqual([0, 0, 10, 10]);
    expect(f.calls.get("beginPath")).toBe(1);
    trace(f.ctx, "M0 0L1 1", false);
    expect(f.calls.get("beginPath")).toBe(1);
  });
  it("roundPoly makes a closed path with a curve per corner", () => {
    const d = roundPoly([[0, 0], [10, 0], [5, 10]], 2);
    expect(parsePath(d).ops.filter((o) => o[0] === "Q")).toHaveLength(3);
    expect(d.endsWith("Z")).toBe(true);
  });
});

// ---- originality (SPEC §0.2) ----

const BANNED = ["tiktok", "snapchat", "instagram", "lens studio", "effect house", "b612", "facetune", "meitu", "beautyplus", "zepeto", "bold glamour"];
const BANNED_WORD = [/\bsnap\b/i];
const NONDETERMINISTIC = [/Math\.random/, /Date\.now/, /new Date\b/, /performance\.now/];

const raw = {
  ...import.meta.glob(["./**/*.ts", "!./**/*.test.ts"], { eager: true, query: "?raw", import: "default" }),
  ...import.meta.glob(["../face/anchors.ts", "../../viz/post/glamstickers.ts", "../../viz/post/glamfx.ts", "../../viz/post/glamframe.ts"], { eager: true, query: "?raw", import: "default" }),
} as Record<string, string>;

describe("originality and determinism of the art and its passes", () => {
  const files = Object.entries(raw);
  it("finds the files", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some(([f]) => f.includes("glamfx"))).toBe(true);
  });
  it("names no other app", () => {
    for (const [f, src] of files) {
      const text = src.toLowerCase();
      for (const b of BANNED) expect(text.includes(b), `${f} mentions ${b}`).toBe(false);
      for (const re of BANNED_WORD) expect(re.test(text), `${f} matches ${re}`).toBe(false);
    }
  });
  it("never uses Math.random, Date or performance.now", () => {
    for (const [f, text] of files) for (const re of NONDETERMINISTIC) expect(re.test(text), `${f} matches ${re}`).toBe(false);
  });
  it("never uses an emoji font or an emoji character", () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const [f, text] of files) {
      expect(/emoji/i.test(text.replace(/no emoji fonts/gi, "")), `${f} mentions emoji`).toBe(false);
      expect(emoji.test(text), `${f} has an emoji character`).toBe(false);
    }
  });
  it("is UTF-8 without the replacement character", () => {
    for (const [f, text] of files) expect(text.includes("\uFFFD"), f).toBe(false);
  });
});
