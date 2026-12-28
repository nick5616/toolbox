import { describe, expect, it } from "vitest";
import type { CrateEntry } from "@/lib/api";
import { buildTree, clickSelect, entriesToUnpack, flatten, listText, NO_SELECTION, selectAll, selectionTotals } from "./tree";

const e = (path: string, o: Partial<CrateEntry> = {}): CrateEntry => ({
  path,
  name: path.split("/").pop() ?? path,
  dir: false,
  size: 10,
  packed: 4,
  modified: 0,
  encrypted: false,
  program: false,
  skip: "",
  ...o,
});

const ENTRIES: CrateEntry[] = [
  e("readme.txt", { size: 5, packed: 3 }),
  e("src/b.go", { size: 20, packed: 8, modified: 2000 }),
  e("src/a.go", { size: 30, packed: 10, modified: 3000 }),
  e("src/lib/x.go"), // "src" and "src/lib" are not listed: implied
  e("docs", { dir: true, size: 0, packed: 0 }),
  e("docs/10.md"),
  e("docs/2.md"),
  e("tool.exe", { program: true }),
  e("link", { skip: "link", size: 0 }),
];

describe("buildTree", () => {
  const t = buildTree(ENTRIES);

  it("makes the folders the paths imply and sorts folders first, names naturally", () => {
    expect(t.roots.map((r) => r.path)).toEqual(["docs", "src", "link", "readme.txt", "tool.exe"]);
    expect(t.byPath.get("src")?.entry).toBeNull();
    expect(t.byPath.get("src")?.dir).toBe(true);
    expect(t.byPath.get("src")?.children.map((c) => c.name)).toEqual(["lib", "a.go", "b.go"]);
    expect(t.byPath.get("docs")?.children.map((c) => c.name)).toEqual(["2.md", "10.md"]);
  });

  it("adds sizes and counts up through folders, leaving skipped entries out", () => {
    const src = t.byPath.get("src");
    expect(src?.size).toBe(60);
    expect(src?.packed).toBe(22);
    expect(src?.files).toBe(3);
    expect(src?.modified).toBe(3000);
    expect(t.byPath.get("link")?.files).toBe(0);
    expect(t.byPath.get("link")?.skip).toBe("link");
  });

  it("carries marks for programs and encrypted files up to their folders", () => {
    const x = buildTree([e("a/b.bin", { encrypted: true }), e("a/run.bat", { program: true })]);
    expect(x.byPath.get("a")?.encrypted).toBe(true);
    expect(x.byPath.get("a/run.bat")?.program).toBe(true);
  });

  it("never splits an unsafe path into folders", () => {
    const x = buildTree([e("../evil.txt", { skip: "unsafe path" }), e("/abs/file", { skip: "unsafe path" })]);
    expect(x.roots.map((r) => r.name).sort()).toEqual(["../evil.txt", "/abs/file"]);
    expect(x.roots.every((r) => r.skip === "unsafe path" && !r.dir)).toBe(true);
  });

  it("copes with backslashes, ./ and trailing slashes", () => {
    const x = buildTree([e("./a\\b.txt"), e("c/", { dir: true })]);
    expect(x.byPath.has("a/b.txt")).toBe(true);
    expect(x.byPath.get("c")?.dir).toBe(true);
  });

  it("is empty for no entries", () => {
    expect(buildTree([]).roots).toEqual([]);
  });
});

describe("flatten", () => {
  const t = buildTree(ENTRIES);

  it("shows only open folders' children", () => {
    expect(flatten(t.roots, new Set()).map((r) => r.node.path)).toEqual(["docs", "src", "link", "readme.txt", "tool.exe"]);
    const rows = flatten(t.roots, new Set(["src"]));
    expect(rows.map((r) => [r.node.path, r.depth])).toEqual([
      ["docs", 0],
      ["src", 0],
      ["src/lib", 1],
      ["src/a.go", 1],
      ["src/b.go", 1],
      ["link", 0],
      ["readme.txt", 0],
      ["tool.exe", 0],
    ]);
  });

  it("a filter shows matches and the folders leading to them, all open", () => {
    expect(flatten(t.roots, new Set(), "x.go").map((r) => r.node.path)).toEqual(["src", "src/lib", "src/lib/x.go"]);
    expect(flatten(t.roots, new Set(), "  README ").map((r) => r.node.path)).toEqual(["readme.txt"]);
    expect(flatten(t.roots, new Set(), "nothing like it")).toEqual([]);
  });

  it("a folder that matches shows everything inside it", () => {
    expect(flatten(t.roots, new Set(), "docs").map((r) => r.node.path)).toEqual(["docs", "docs/2.md", "docs/10.md"]);
  });
});

describe("selection", () => {
  const order = ["a", "b", "c", "d", "e"];

  it("a plain click selects just that row", () => {
    const s = clickSelect(clickSelect(NO_SELECTION, order, "b", {}), order, "d", {});
    expect([...s.selected]).toEqual(["d"]);
    expect(s.anchor).toBe("d");
  });

  it("Ctrl toggles", () => {
    let s = clickSelect(NO_SELECTION, order, "a", {});
    s = clickSelect(s, order, "c", { ctrl: true });
    expect([...s.selected].sort()).toEqual(["a", "c"]);
    s = clickSelect(s, order, "a", { ctrl: true });
    expect([...s.selected]).toEqual(["c"]);
  });

  it("Shift selects the range from the anchor, in either direction, and keeps the anchor", () => {
    let s = clickSelect(NO_SELECTION, order, "b", {});
    s = clickSelect(s, order, "d", { shift: true });
    expect([...s.selected]).toEqual(["b", "c", "d"]);
    s = clickSelect(s, order, "a", { shift: true });
    expect([...s.selected]).toEqual(["a", "b"]);
    expect(s.anchor).toBe("b");
  });

  it("Shift+Ctrl adds the range to what is already selected", () => {
    let s = clickSelect(NO_SELECTION, order, "a", {});
    s = clickSelect(s, order, "c", { ctrl: true });
    s = clickSelect(s, order, "e", { shift: true, ctrl: true });
    expect([...s.selected].sort()).toEqual(["a", "c", "d", "e"]);
  });

  it("Shift without an anchor acts as a plain click", () => {
    expect([...clickSelect(NO_SELECTION, order, "c", { shift: true }).selected]).toEqual(["c"]);
  });

  it("select all takes every visible row", () => {
    expect(selectAll(order).selected.size).toBe(5);
    expect(selectAll([]).anchor).toBeNull();
  });
});

describe("entriesToUnpack", () => {
  const t = buildTree(ENTRIES);

  it("leaves out entries under a selected folder and entries Crate never unpacks", () => {
    const sel = new Set(["src", "src/a.go", "src/lib/x.go", "link", "readme.txt"]);
    expect(entriesToUnpack(sel, t.byPath)).toEqual(["readme.txt", "src"]);
  });

  it("keeps separate files of a folder that is not selected", () => {
    expect(entriesToUnpack(new Set(["src/b.go", "src/a.go"]), t.byPath)).toEqual(["src/a.go", "src/b.go"]);
  });

  it("ignores paths that aren't in the archive", () => {
    expect(entriesToUnpack(new Set(["nope"]), t.byPath)).toEqual([]);
  });

  it("totals what would be unpacked", () => {
    expect(selectionTotals(["src", "readme.txt"], t.byPath)).toEqual({ files: 4, bytes: 65 });
  });
});

describe("listText", () => {
  it("one path per line, folders with a slash", () => {
    expect(listText([e("a", { dir: true }), e("a/b.txt")])).toBe("a/\na/b.txt");
  });
});
