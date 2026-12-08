import { describe, expect, it } from "vitest";
import { answerGlamMix } from "./host/mix";
import { looksIn } from "./looks";
import { mixLook } from "./mix";
import { PALETTES } from "./palettes";
import { COLLECTIONS, LOOK_CAPS, type GlamLook } from "./types";
import { validateLook } from "./validate";

/** Every #rrggbb in a look except the colour layer's own (a Color Grader look keeps its colours). */
function hexes(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") {
    if (/^#[0-9a-f]{6}$/i.test(v)) out.push(v.toLowerCase());
  } else if (Array.isArray(v)) {
    v.forEach((x) => hexes(x, out));
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (k !== "color" || typeof x === "string") hexes(x, out);
  }
  return out;
}

describe("palettes", () => {
  it("has 40 named palettes of 4 or 5 valid colours, with unique ids", () => {
    expect(PALETTES).toHaveLength(40);
    const ids = new Set(PALETTES.map((p) => p.id));
    expect(ids.size).toBe(40);
    for (const p of PALETTES) {
      expect(p.id).toMatch(/^[a-z0-9-]{1,20}$/);
      expect(p.name.length).toBeGreaterThan(0);
      expect(p.colors.length).toBeGreaterThanOrEqual(4);
      expect(p.colors.length).toBeLessThanOrEqual(5);
      for (const c of p.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe("mixLook", () => {
  it("is deterministic per seed and options, and different seeds differ", () => {
    for (const w of [0, 0.5, 1]) {
      expect(mixLook(1234, { wildness: w })).toEqual(mixLook(1234, { wildness: w }));
    }
    const names = new Set(Array.from({ length: 40 }, (_, i) => mixLook(i, { wildness: 0.5 }).name));
    expect(names.size).toBeGreaterThan(30);
    expect(JSON.stringify(mixLook(1, { wildness: 0.5 }))).not.toBe(JSON.stringify(mixLook(2, { wildness: 0.5 })));
  });

  it("is always valid, within the caps, named and tagged (500 seeds, every wildness)", () => {
    for (let seed = 0; seed < 500; seed++) {
      const w = (seed % 5) / 4;
      const l = mixLook(seed * 2654435761, { wildness: w });
      const r = validateLook(l);
      expect(r.ok, `seed ${seed}: ${r.ok ? "" : r.error}`).toBe(true);
      expect(l.collection).toBe("mine");
      expect(l.name).toMatch(/ #[0-9a-z]{4}$/);
      expect(l.name.length).toBeLessThanOrEqual(40);
      expect(l.tags).toContain("mix");
      expect(l.stickers?.length ?? 0).toBeLessThanOrEqual(LOOK_CAPS.stickers);
      expect(l.fx?.length ?? 0).toBeLessThanOrEqual(LOOK_CAPS.fx);
      expect(l.paint?.length ?? 0).toBeLessThanOrEqual(LOOK_CAPS.paint);
      expect(l.reactions?.length ?? 0).toBeLessThanOrEqual(LOOK_CAPS.reactions);
      // Something to see, and no reshaping.
      expect(Object.keys(l).filter((k) => !["v", "id", "name", "collection", "blurb", "tags"].includes(k)).length).toBeGreaterThan(0);
      expect(l.shape).toBeUndefined();
    }
  });

  it("puts every colour into its palette", () => {
    for (let seed = 0; seed < 200; seed++) {
      const l = mixLook(seed, { wildness: (seed % 4) / 3 });
      const palette = PALETTES.find((p) => l.tags.includes(p.id));
      expect(palette, `seed ${seed}`).toBeDefined();
      const allowed = new Set(palette?.colors.map((c) => c.toLowerCase()));
      for (const c of hexes(l)) expect(allowed.has(c), `seed ${seed}: ${c}`).toBe(true);
      expect(l.name.startsWith(palette?.name ?? "?")).toBe(true);
    }
  });

  it("takes parts only from the allowed collections", () => {
    const allowed = ["kawaii", "moods", "y2k"] as const;
    for (let seed = 0; seed < 100; seed++) {
      const l = mixLook(seed, { collections: allowed, wildness: 0.7 });
      const used = l.tags.filter((t) => (COLLECTIONS as readonly string[]).includes(t));
      expect(used.length).toBeGreaterThan(0);
      for (const t of used) expect((allowed as readonly string[]).includes(t), `seed ${seed}: ${t}`).toBe(true);
    }
  });

  it("works for a one-collection pool and an empty list, and wilder means more parts", () => {
    for (let seed = 0; seed < 30; seed++) {
      expect(validateLook(mixLook(seed, { collections: ["hair"], wildness: 1 })).ok).toBe(true);
      expect(validateLook(mixLook(seed, { collections: [], wildness: 0 })).ok).toBe(true);
    }
    const parts = (w: number) => {
      let n = 0;
      for (let s = 0; s < 200; s++) {
        const l: GlamLook = mixLook(s, { wildness: w });
        n += (l.stickers?.length ?? 0) + (l.fx?.length ?? 0) + (l.paint?.length ?? 0) + (l.hair ? 1 : 0) + (l.reactions?.length ?? 0);
      }
      return n;
    };
    expect(parts(1)).toBeGreaterThan(parts(0));
  });

  it("only borrows from looks that exist", () => {
    expect(looksIn("kawaii").length).toBeGreaterThan(0);
    const l = mixLook(7, { collections: ["kawaii"], wildness: 1 });
    expect(l.id).toBe("mix-7");
  });
});

describe("answerGlamMix", () => {
  it("mixes from the named collections, ignoring unknown ones, and matches mixLook", () => {
    const l = answerGlamMix({ seed: 99, collections: ["kawaii", "nonsense"], wildness: 0.6 });
    expect(l).toEqual(mixLook(99, { collections: ["kawaii"], wildness: 0.6 }));
    expect(answerGlamMix({ seed: 5, collections: [], wildness: 0.4 })).toEqual(mixLook(5, { wildness: 0.4 }));
    expect(validateLook(l).ok).toBe(true);
  });
});
