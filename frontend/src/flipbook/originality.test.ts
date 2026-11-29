/**
 * Originality (Phase 22 SPEC §0.3): nothing in Flipbook's code or strings may
 * name or suggest the product it takes ideas from. The pattern is assembled
 * from pieces so this file doesn't contain the names it forbids. A Go test
 * (modules/flipbook/originality_test.go) scans the backend.
 */
import { describe, expect, it } from "vitest";

const FORBIDDEN = new RegExp(["flip" + "note", "hat" + "ena", "nin" + "tendo", "ugo" + "memo", "\\bds" + "i?\\b"].join("|"), "i");

const files = {
  ...import.meta.glob("./**/*.{ts,tsx,css}", { eager: true, query: "?raw", import: "default" }),
  ...import.meta.glob("../tools/flipbook/**/*.{ts,tsx,css}", { eager: true, query: "?raw", import: "default" }),
  ...import.meta.glob("../pipelines/steps/flipbook.tsx", { eager: true, query: "?raw", import: "default" }),
} as Record<string, string>;

describe("originality", () => {
  it("scans the sources", () => {
    expect(Object.keys(files).length).toBeGreaterThan(10);
  });

  it("names nothing it must not", () => {
    const hits = Object.entries(files)
      .filter(([path, src]) => !path.endsWith("originality.test.ts") && typeof src === "string")
      .flatMap(([path, src]) => {
        const m = FORBIDDEN.exec(src);
        return m ? [`${path}: ${m[0]}`] : [];
      });
    expect(hits).toEqual([]);
  });
});
