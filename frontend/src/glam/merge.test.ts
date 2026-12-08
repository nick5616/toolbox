import { describe, expect, it } from "vitest";
import { stackLooks } from "./merge";
import { builtInLook } from "./looks";
import { LOOK_CAPS, type FxItem, type GlamLook, type StickerItem } from "./types";
import { validateLook } from "./validate";

const look = (id: string, over: Partial<GlamLook> = {}): GlamLook => ({ v: 1, id, name: id.toUpperCase(), collection: "natural", blurb: "", tags: [id], ...over });
const sticker = (n: number): StickerItem => ({ art: "heart", anchor: "face", scale: 1, offset: [n, 0], motion: "none", behind: false });
const fx = (n: number): FxItem => ({ kind: "hearts", emit: "screen", amount: 0.5, size: 1, speed: 1, seed: n });

describe("stackLooks", () => {
  it("refuses an empty stack and returns a single look as is", () => {
    expect(() => stackLooks([])).toThrow();
    const a = look("a", { skin: { smooth: 0.1, even: 0, glow: 0, keepTexture: 0.5, body: false } });
    const s = stackLooks([a]);
    expect(s.look).toEqual(a);
    expect(s.trimmed).toEqual([]);
  });

  it("takes the maximum of each skin field and any body", () => {
    const { look: l } = stackLooks([
      look("a", { skin: { smooth: 0.2, even: 0.9, glow: 0, keepTexture: 0.3, body: false } }),
      look("b", { skin: { smooth: 0.7, even: 0.1, glow: 0.4, keepTexture: 0.5, body: true } }),
    ]);
    expect(l.skin).toEqual({ smooth: 0.7, even: 0.9, glow: 0.4, keepTexture: 0.5, body: true });
  });

  it("sums shape fields (clamped), takes the last mirror that isn't off and the largest wobble", () => {
    const { look: l } = stackLooks([
      look("a", { shape: { eyes: 0.8, nose: -0.2, mirror: "left", wobble: 0.2 } }),
      look("b", { shape: { eyes: 0.7, jaw: 0.3, mirror: "off", wobble: 0.5 } }),
    ]);
    expect(l.shape).toEqual({ eyes: 1, nose: -0.2, jaw: 0.3, mirror: "left", wobble: 0.5 });
    const { look: m } = stackLooks([look("a", { shape: { mirror: "left" } }), look("b", { shape: { mirror: "right" } })]);
    expect(m.shape?.mirror).toBe("right");
    expect(stackLooks([look("a"), look("b")]).look.shape).toBeUndefined();
  });

  it("replaces makeup per item, and eyes, hair, colour and frame whole", () => {
    const a = look("a", {
      makeup: { lips: { color: "#111111", finish: "matte", amount: 1 }, blush: { color: "#222222", placement: "apple", amount: 0.3 } },
      eyes: { sparkle: 0.2, brighten: 0 },
      hair: { color: "#333333", style: "solid", amount: 1, shine: 0 },
      color: { look: "noir", wild: 0.5 },
      frame: { kind: "polaroid" },
    });
    const b = look("b", {
      makeup: { lips: { color: "#aaaaaa", finish: "gloss", amount: 0.5 } },
      eyes: { sparkle: 0.9, brighten: 0.1 },
      color: { look: "candy", wild: 0.2 },
    });
    const { look: l } = stackLooks([a, b]);
    expect(l.makeup?.lips?.color).toBe("#aaaaaa");
    expect(l.makeup?.blush?.color).toBe("#222222");
    expect(l.eyes?.sparkle).toBe(0.9);
    expect(l.hair?.color).toBe("#333333");
    expect(l.color?.look).toBe("candy");
    expect(l.frame?.kind).toBe("polaroid");
  });

  it("concatenates lists and keeps the last N over the caps, saying which lists were trimmed", () => {
    const a = look("a", { stickers: [1, 2, 3, 4, 5].map(sticker), fx: [fx(1), fx(2)] });
    const b = look("b", { stickers: [6, 7, 8, 9].map(sticker), fx: [fx(3)] });
    const s = stackLooks([a, b]);
    expect(s.look.stickers).toHaveLength(LOOK_CAPS.stickers);
    expect(s.look.stickers?.[0]?.offset?.[0]).toBe(2);
    expect(s.look.stickers?.at(-1)?.offset?.[0]).toBe(9);
    expect(s.look.fx?.map((f) => f.seed)).toEqual([1, 2, 3]);
    expect(s.trimmed).toEqual(["stickers"]);
  });

  it("makes a valid, named look from four built-ins and uses only the last four", () => {
    const ids = ["kitty", "fairy", "red-carpet", "dewy", "disco-glam"];
    const looks = ids.map((id) => builtInLook(id) as GlamLook);
    const s = stackLooks(looks);
    const r = validateLook(s.look);
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(s.look.collection).toBe("mine");
    expect(s.look.name).not.toContain("Kitty");
    expect(s.look.name).toContain("Fairy");
    expect(s.look.name.length).toBeLessThanOrEqual(40);
    expect(s.look.tags.length).toBeLessThanOrEqual(LOOK_CAPS.tags);
  });

  it("does not change its inputs", () => {
    const a = look("a", { stickers: [sticker(1)] });
    const b = look("b", { stickers: [sticker(2)] });
    const before = structuredClone([a, b]);
    stackLooks([a, b]);
    expect([a, b]).toEqual(before);
  });
});
