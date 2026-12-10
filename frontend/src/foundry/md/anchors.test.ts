import { describe, expect, it } from "vitest";
import { anchorize, slugify } from "./anchors";
import { parseMarkdown } from "./parse";

const ids = (md: string) => anchorize(parseMarkdown(md)).units.map((u) => u.anchor);

const DOC = `# Spec

Intro text.

## Goal

First goal paragraph.

Second goal paragraph.

## Design

Design intro.

- item one
- item two
  - nested

Third.

\`\`\`go
x
\`\`\`

Fourth paragraph.

### Detail

Detail text.
`;

describe("anchors", () => {
  it("builds paths of heading slugs and indices", () => {
    const a = ids(DOC);
    expect(a).toContain("h1:spec");
    expect(a).toContain("h1:spec/p:1");
    expect(a).toContain("h1:spec/h2:goal");
    expect(a).toContain("h1:spec/h2:goal/p:2");
    expect(a).toContain("h1:spec/h2:design/p:1");
    expect(a).toContain("h1:spec/h2:design/ul:1/li:2");
    expect(a).toContain("h1:spec/h2:design/ul:1/li:2/ul:1/li:1");
    expect(a).toContain("h1:spec/h2:design/p:2");
    expect(a).toContain("h1:spec/h2:design/pre:1");
    expect(a).toContain("h1:spec/h2:design/p:3");
    expect(a).toContain("h1:spec/h2:design/h3:detail/p:1");
  });

  it("uses the h2:design/p:3 shape without a top heading", () => {
    const a = ids("## Design\n\na\n\nb\n\nc");
    expect(a).toEqual(["h2:design", "h2:design/p:1", "h2:design/p:2", "h2:design/p:3"]);
  });

  it("sibling headings do not nest", () => {
    expect(ids("## A\n\nx\n\n## B\n\ny")).toEqual(["h2:a", "h2:a/p:1", "h2:b", "h2:b/p:1"]);
  });

  it("is unique and stable when another section is edited", () => {
    const before = ids(DOC);
    expect(new Set(before).size).toBe(before.length);
    const edited = DOC.replace("First goal paragraph.", "First goal paragraph.\n\nBrand new paragraph.\n\n- and a list");
    const after = ids(edited);
    const design = (l: string[]) => l.filter((x) => x.startsWith("h1:spec/h2:design"));
    expect(design(after)).toEqual(design(before));
    expect(after.filter((x) => x.startsWith("h1:spec/h2:goal")).length).toBeGreaterThan(before.filter((x) => x.startsWith("h1:spec/h2:goal")).length);
    expect(after).toContain("h1:spec/p:1");
  });

  it("numbers duplicate heading slugs", () => {
    expect(ids("## Notes\n\na\n\n## Notes\n\nb")).toEqual(["h2:notes", "h2:notes/p:1", "h2:notes-2", "h2:notes-2/p:1"]);
  });

  it("makes callouts and quotes one unit each", () => {
    const a = anchorize(parseMarkdown("> [!NOTE]\n> hi\n\n> quote"));
    expect(a.units.map((u) => [u.anchor, u.kind])).toEqual([
      ["co:1", "co"],
      ["bq:1", "bq"],
    ]);
  });

  it("slugifies unicode and empty headings", () => {
    expect(slugify("Café & Crème!")).toBe("café-crème");
    expect(slugify("!!!")).toBe("section");
    expect(slugify("A".repeat(100)).length).toBeLessThanOrEqual(40);
  });
});
