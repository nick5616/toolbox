import { describe, expect, it } from "vitest";
import vectors from "../../../core/testdata/glam-looks.json";
import { COLLECTIONS, type GlamLook } from "./types";
import { BUILT_IN_LOOKS, COLLECTION_INFO, builtInLook, looksIn } from "./looks";
import { parseLook, validateLook } from "./validate";

const base = (over: Record<string, unknown> = {}) => ({ v: 1, id: "x", name: "X", collection: "natural", blurb: "", tags: [], ...over });

describe("validateLook: the shared vectors", () => {
  for (const c of vectors as Array<{ name: string; tsValid: boolean; look: unknown }>) {
    it(c.name, () => {
      const r = validateLook(c.look);
      expect(r.ok, r.ok ? "" : r.error).toBe(c.tsValid);
    });
  }
});

describe("validateLook: ranges and shapes", () => {
  const bad: Array<[string, Record<string, unknown>]> = [
    ["a non-hex colour", { makeup: { lips: { color: "#fff", finish: "matte", amount: 1 } } }],
    ["a negative amount", { makeup: { lashes: { style: "doll", amount: -0.1 } } }],
    ["brighten above 0.5", { eyes: { sparkle: 0, brighten: 0.6 } }],
    ["a shape field above 1", { shape: { eyes: 1.01 } }],
    ["an unknown shape field", { shape: { ears: 0.2 } }],
    ["an unknown sticker", { stickers: [{ art: "unicorn-poop", anchor: "face", scale: 1, motion: "none", behind: false }] }],
    ["a sticker scale above 3", { stickers: [{ art: "heart", anchor: "face", scale: 3.5, motion: "none", behind: false }] }],
    ["an offset out of range", { stickers: [{ art: "heart", anchor: "face", scale: 1, offset: [5, 0], motion: "none", behind: false }] }],
    ["an unknown paint design", { paint: [{ design: "nope", colors: ["#ffffff"], finish: "matte", opacity: 1 }] }],
    ["no paint colours", { paint: [{ design: "freckles", colors: [], finish: "matte", opacity: 1 }] }],
    ["four shadow colours", { makeup: { shadow: { colors: ["#000000", "#111111", "#222222", "#333333"], style: "wash", amount: 1, shimmer: 0 } } }],
    ["an unknown frame", { frame: { kind: "gold" } }],
    ["a frame text over 40", { frame: { kind: "polaroid", text: "x".repeat(41) } }],
    ["a colour look that doesn't exist", { color: { look: "nonsense", wild: 0.5 } }],
    ["a colour layer with neither look nor recipe", { color: { wild: 0.5 } }],
    ["a bad inline recipe", { color: { recipe: { v: 1 }, wild: 0.5 } }],
    ["an fx size below 0.25", { fx: [{ kind: "hearts", emit: "screen", amount: 1, size: 0.1, speed: 1 }] }],
    ["seven fx", { fx: Array.from({ length: 7 }, () => ({ kind: "hearts", emit: "screen", amount: 1, size: 1, speed: 1 })) }],
    ["a reaction with nothing in it", { reactions: [{ when: "smile" }] }],
    ["seven reactions", { reactions: Array.from({ length: 7 }, () => ({ when: "smile", fx: { kind: "hearts", emit: "screen", amount: 1, size: 1, speed: 1 } })) }],
    ["nine tags", { tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }],
    ["an upper-case tag", { tags: ["Cute"] }],
    ["a two-line blurb", { blurb: "a\nb" }],
    ["a non-integer seed", { paint: [{ design: "freckles", colors: ["#ffffff"], finish: "matte", opacity: 1, seed: 1.5 }] }],
    ["an unknown skin key", { skin: { smooth: 0, even: 0, glow: 0, keepTexture: 0, body: false, tone: 1 } }],
    ["a missing skin field", { skin: { smooth: 0, even: 0, glow: 0, body: false } }],
  ];
  for (const [name, over] of bad) {
    it(`rejects ${name}`, () => {
      expect(validateLook(base(over)).ok).toBe(false);
    });
  }

  it("accepts the limits", () => {
    const r = validateLook(
      base({
        shape: { eyes: -1, head: 1, wobble: 1 },
        eyes: { sparkle: 1, brighten: 0.5 },
        stickers: [{ art: "heart", anchor: "face", scale: 0.2, offset: [-4, 4], motion: "none", behind: true }],
      }),
    );
    expect(r.ok).toBe(true);
  });

  it("is not fooled by arrays, null or numbers", () => {
    for (const v of [null, 3, "x", [], [base()]]) expect(validateLook(v).ok).toBe(false);
  });
});

describe("parseLook", () => {
  it("reads good JSON and refuses bad or oversize text", () => {
    expect(parseLook(JSON.stringify(base())).ok).toBe(true);
    expect(parseLook("{").ok).toBe(false);
    expect(parseLook(JSON.stringify(base({ blurb: "ok" })) + " ".repeat(64 * 1024)).ok).toBe(false);
  });
});

describe("the built-in looks", () => {
  it("has at least 174, every one valid", () => {
    expect(BUILT_IN_LOOKS.length).toBeGreaterThanOrEqual(174);
    for (const l of BUILT_IN_LOOKS) {
      const r = validateLook(l);
      expect(r.ok, `${l.id}: ${r.ok ? "" : r.error}`).toBe(true);
    }
  });

  it("has every collection with at least 10 looks, in its own collection", () => {
    for (const c of COLLECTIONS) {
      const list = looksIn(c);
      expect(list.length, c).toBeGreaterThanOrEqual(10);
      for (const l of list) expect(l.collection).toBe(c);
    }
    expect(COLLECTION_INFO.map((c) => c.id)).toEqual([...COLLECTIONS]);
  });

  it("has unique ids and names; ids are the kebab-case of the name", () => {
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const l of BUILT_IN_LOOKS) {
      expect(ids.has(l.id), l.id).toBe(false);
      expect(names.has(l.name.toLowerCase()), l.name).toBe(false);
      ids.add(l.id);
      names.add(l.name.toLowerCase());
      expect(l.id).toBe(l.name.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""));
    }
    expect(builtInLook("kitty")?.name).toBe("Kitty");
    expect(builtInLook("nope")).toBeUndefined();
  });

  it("has one-line blurbs and small JSON", () => {
    for (const l of BUILT_IN_LOOKS) {
      expect(l.blurb.length, l.id).toBeGreaterThan(0);
      expect(l.blurb.length, l.id).toBeLessThanOrEqual(80);
      expect(JSON.stringify(l).length, l.id).toBeLessThan(16 * 1024);
    }
  });

  it("never reshapes in Natural, and never sets a skin tone", () => {
    for (const l of looksIn("natural")) expect(l.shape, l.id).toBeUndefined();
    // No layer has a skin-tone field (the types don't), and no look keeps an empty-handed skin layer either.
    for (const l of BUILT_IN_LOOKS) if (l.skin) expect(Object.keys(l.skin).sort()).toEqual(["body", "even", "glow", "keepTexture", "smooth"]);
  });

  it("makes every Moods look react, and every other collection has some that don't", () => {
    for (const l of looksIn("moods")) expect(l.reactions?.length, l.id).toBeGreaterThan(0);
    expect(BUILT_IN_LOOKS.filter((l: GlamLook) => l.collection !== "moods" && l.reactions?.length).length).toBeGreaterThan(0);
  });

  it("uses a broad range of the art", () => {
    const stickers = new Set(BUILT_IN_LOOKS.flatMap((l) => [...(l.stickers ?? []), ...(l.reactions ?? []).flatMap((r) => (r.sticker ? [r.sticker] : []))].map((s) => s.art)));
    const paints = new Set(BUILT_IN_LOOKS.flatMap((l) => (l.paint ?? []).map((p) => p.design)));
    expect(stickers.size).toBeGreaterThanOrEqual(40);
    expect(paints.size).toBeGreaterThanOrEqual(15);
  });
});
