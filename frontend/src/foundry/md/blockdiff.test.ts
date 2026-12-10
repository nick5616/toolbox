import { describe, expect, it } from "vitest";
import { diffMarkdown } from "./blockdiff";

describe("diffMarkdown", () => {
  const A = "## Goal\n\nShip it.\n\nKeep the old way.\n\n## Design\n\nUse SQLite.\n";

  it("reports no change for identical text", () => {
    const d = diffMarkdown(A, A);
    expect(d.counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(Object.values(d.status).every((s) => s === "same")).toBe(true);
  });

  it("finds changed, added and removed blocks", () => {
    const B = "## Goal\n\nShip it fast.\n\n## Design\n\nUse SQLite.\n\nAnd a cache.\n";
    const d = diffMarkdown(A, B);
    expect(d.status["h2:goal/p:1"]).toBe("changed");
    expect(d.was["h2:goal/p:1"]).toBe("Ship it.");
    expect(d.status["h2:design/p:2"]).toBe("added");
    expect(d.status["h2:design/p:1"]).toBe("same");
    expect(d.removed.map((r) => r.text)).toEqual(["Keep the old way."]);
    expect(d.removed[0]?.after).toBe("h2:goal/p:1");
    expect(d.counts).toEqual({ added: 1, removed: 1, changed: 1 });
  });

  it("treats a moved or renumbered block with the same text as unchanged", () => {
    const B = "## Goal\n\nKeep the old way.\n\nShip it.\n\n## Design\n\nUse SQLite.\n";
    const d = diffMarkdown(A, B);
    expect(d.counts.added + d.counts.removed).toBe(0);
  });

  it("ignores whitespace-only edits", () => {
    expect(diffMarkdown("a  b\n\nc", "a b\n\nc").counts).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("anchors removed blocks at the start", () => {
    const d = diffMarkdown("first\n\nsecond", "second");
    expect(d.removed).toEqual([{ after: "", anchor: "p:1", text: "first" }]);
  });

  it("handles empty documents", () => {
    expect(diffMarkdown("", "").counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(diffMarkdown("", "x").counts.added).toBe(1);
    expect(diffMarkdown("x", "").counts.removed).toBe(1);
  });
});
