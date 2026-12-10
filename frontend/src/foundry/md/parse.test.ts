import { describe, expect, it } from "vitest";
import vectors from "../../../../core/testdata/foundry-md.json";
import { inlineText, parseInline, parseMarkdown, safeHref } from "./parse";

describe("foundry markdown vectors", () => {
  const cases = vectors.cases as Array<{ name: string; md: string; ast: unknown }>;
  it("has at least 40 cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });
  for (const c of cases) {
    it(c.name, () => {
      expect(parseMarkdown(c.md)).toEqual(c.ast);
    });
  }
});

describe("robustness", () => {
  const alphabet = ["*", "_", "`", "[", "]", "(", ")", "!", "<", ">", "#", "-", "+", "|", "~", "\\", "\n", " ", "  ", "\t", "a", "1.", "http://x", ":", "=", "```", "> ", "- [ ] "];
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  it("never throws on random markdown-ish strings", () => {
    const r = rng(7);
    for (let k = 0; k < 400; k++) {
      let s = "";
      const len = Math.floor(r() * 120);
      for (let i = 0; i < len; i++) s += alphabet[Math.floor(r() * alphabet.length)];
      expect(() => parseMarkdown(s)).not.toThrow();
    }
  });

  it("stays fast on adversarial input", () => {
    const inputs = ["*".repeat(50_000), "[".repeat(30_000), "`".repeat(20_000) + "a", "*a ".repeat(15_000), "[a](".repeat(10_000), "> ".repeat(5_000) + "x", "- ".repeat(5_000) + "x", "_a ".repeat(15_000), "~~a ".repeat(10_000), "`a ".repeat(15_000)];
    for (const s of inputs) {
      const t = performance.now();
      parseMarkdown(s);
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });

  it("limits nesting depth without blowing the stack", () => {
    expect(() => parseMarkdown("> ".repeat(500) + "deep")).not.toThrow();
    expect(() => parseMarkdown(Array.from({ length: 300 }, (_, i) => " ".repeat(i * 2) + "- x").join("\n"))).not.toThrow();
  });
});

describe("inline helpers", () => {
  it("flattens inline nodes to text", () => {
    expect(inlineText(parseInline("a **b** `c` [d](https://e.f) ![g](h)"))).toBe("a b c d g");
  });
  it("allows only http, https and mailto hrefs", () => {
    expect(safeHref("https://a.b/c")).toBe("https://a.b/c");
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref("file:///etc/passwd")).toBeNull();
    expect(safeHref("../rel")).toBeNull();
  });
});
