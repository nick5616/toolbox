import { describe, expect, it } from "vitest";
import { matchSize, parseSizeQuery } from "./media";

describe("window-aware media queries", () => {
  it("parses width/height queries", () => {
    expect(parseSizeQuery("(max-width: 1099px)")).toEqual([[{ kind: "max-width", px: 1099 }]]);
    expect(parseSizeQuery("(min-width: 600px) and (max-height: 659px), (max-width: 300px)")).toEqual([
      [
        { kind: "min-width", px: 600 },
        { kind: "max-height", px: 659 },
      ],
      [{ kind: "max-width", px: 300 }],
    ]);
  });

  it("leaves other features to matchMedia", () => {
    expect(parseSizeQuery("(prefers-reduced-motion: reduce)")).toBeNull();
    expect(parseSizeQuery("(max-width: 50em)")).toBeNull();
    expect(parseSizeQuery("")).toBeNull();
  });

  it("evaluates against a box", () => {
    const q = parseSizeQuery("(max-width: 1099px), (max-height: 659px)");
    expect(q).not.toBeNull();
    if (!q) return;
    expect(matchSize(q, 1200, 800)).toBe(false);
    expect(matchSize(q, 1000, 800)).toBe(true);
    expect(matchSize(q, 1200, 600)).toBe(true);
  });
});
