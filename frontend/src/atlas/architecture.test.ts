import { describe, expect, it } from "vitest";

/** The renderer engine rule: no React, and never a tool (CLAUDE.md "Atlas"). */
const files = import.meta.glob("./*.ts", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;

describe("atlas engine", () => {
  const sources = Object.entries(files).filter(([f]) => !f.endsWith(".test.ts"));
  it("has source files to check", () => {
    expect(sources.length).toBeGreaterThan(6);
  });
  it.each(sources)("%s imports no React and no tool", (_file, src) => {
    const specs = [...src.matchAll(/\bfrom\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1] ?? m[2] ?? "");
    for (const s of specs) {
      expect(s.startsWith("react"), `${s} (React)`).toBe(false);
      expect(s.includes("/tools") || s.startsWith("@/tools"), `${s} (a tool)`).toBe(false);
      expect(s.startsWith("@bindings") || s.includes("bindings/"), `${s} (the engine takes plain data)`).toBe(false);
    }
  });
});
