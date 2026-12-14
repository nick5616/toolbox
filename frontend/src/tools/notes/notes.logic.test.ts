import { describe, expect, it } from "vitest";
import type { NoteListing, NoteRow } from "@/lib/api";
import { linkTextFor, makeResolver, normTarget } from "./resolve";
import { scanNote, type Mark } from "./scan";
import { buildSections, flatten, matchesFilter } from "./tree";

const row = (path: string, title = path.replace(/^.*\//, "").replace(/\.md$/, ""), extra: Partial<NoteRow> = {}): NoteRow =>
  ({ path, title, mtime: 1, size: 1, daily: "", tags: [], ...extra }) as NoteRow;

describe("resolver", () => {
  const rows = [row("Filter.md"), row("Audio/Filter.md"), row("Projects/Synth build.md"), row("Daily/2026-12-13.md", "2026-12-13", { daily: "2026-12-13" })];
  const resolve = makeResolver(rows);
  it("matches a bare name case-insensitively, shortest path first", () => {
    expect(resolve("filter")?.path).toBe("Filter.md");
    expect(resolve("Synth Build")?.path).toBe("Projects/Synth build.md");
    expect(resolve("  [x]")).toBeUndefined();
  });
  it("matches a path target exactly and never by bare name", () => {
    expect(resolve("audio/filter")?.path).toBe("Audio/Filter.md");
    expect(resolve("Audio/Filter.md")?.path).toBe("Audio/Filter.md");
    expect(resolve("Projects/Nope")).toBeUndefined();
    expect(resolve("2026-12-13")?.path).toBe("Daily/2026-12-13.md");
  });
  it("normalises like Go's NormTarget", () => {
    expect(normTarget("  A\\B\\C.md ")).toBe("a/b/c");
    expect(normTarget("/x/")).toBe("x");
  });
  it("writes the path form only when the name is shared", () => {
    expect(linkTextFor(rows[1]!, rows)).toBe("Audio/Filter");
    expect(linkTextFor(rows[2]!, rows)).toBe("Synth build");
  });
});

describe("tree", () => {
  const list: NoteListing = {
    notes: [
      row("Projects/Synth/Plan.md", "Plan", { tags: ["synth"] }),
      row("Projects/Garden.md", "Garden bench"),
      row("Ideas/Loop.md", "Loop idea", { tags: ["idea", "music"] }),
      row("Top.md", "Top note"),
      row("Daily/2026-12-12.md", "2026-12-12", { daily: "2026-12-12" }),
      row("Daily/2026-12-13.md", "2026-12-13", { daily: "2026-12-13" }),
    ],
    folders: ["Daily", "Ideas", "Projects", "Projects/Synth", "Projects/Empty", "Scratch"],
  };
  it("splits notes into Projects, Notes and Daily", () => {
    const [projects, notes, daily] = buildSections(list);
    expect(projects!.count).toBe(2);
    expect(notes!.count).toBe(2);
    expect(daily!.nodes.map((n) => n.name)).toEqual(["2026-12-13", "2026-12-12"]);
    // Folders first, then notes, each by name; empty folders show without a filter.
    expect(projects!.nodes.map((n) => `${n.kind}:${n.name}`)).toEqual(["folder:Empty", "folder:Synth", "note:Garden bench"]);
    expect(notes!.nodes.map((n) => `${n.kind}:${n.name}`)).toEqual(["folder:Ideas", "folder:Scratch", "note:Top note"]);
    expect(projects!.nodes[1]!.children[0]!.path).toBe("Projects/Synth/Plan.md");
    expect(projects!.nodes[1]!.path).toBe("Projects/Synth");
  });
  it("filters by title, path and #tag, dropping empty folders", () => {
    const sections = buildSections(list, "#synth");
    expect(sections.map((s) => s.count)).toEqual([1, 0, 0]);
    expect(sections[0]!.nodes.map((n) => n.name)).toEqual(["Synth"]);
    expect(buildSections(list, "loop")[1]!.nodes.map((n) => n.name)).toEqual(["Ideas"]);
    expect(matchesFilter(row("a.md", "Alpha beta"), "beta alp")).toBe(true);
    expect(matchesFilter(row("a.md", "Alpha"), "zzz")).toBe(false);
    expect(matchesFilter(row("a.md", "Alpha", { tags: ["x"] }), "#y")).toBe(false);
  });
  it("flattens honouring collapsed folders", () => {
    const [projects] = buildSections(list);
    expect(flatten(projects!.nodes, new Set()).map((n) => n.name)).toEqual(["Empty", "Synth", "Plan", "Garden bench"]);
    expect(flatten(projects!.nodes, new Set(["Projects/Synth"])).map((n) => n.name)).toEqual(["Empty", "Synth", "Garden bench"]);
  });
});

const of = <T extends Mark["type"]>(marks: Mark[], type: T) => marks.filter((m): m is Extract<Mark, { type: T }> => m.type === type);

describe("scanNote", () => {
  it("finds headings and hides their marker", () => {
    const text = "# Title\nbody\n## Two ##\n";
    const h = of(scanNote(text), "heading");
    expect(h.map((m) => [m.level, text.slice(m.markFrom, m.markTo)])).toEqual([[1, "# "], [2, "## "]]);
  });
  it("reads lists, ordered lists and tasks", () => {
    const text = "- one\n  * two\n1. three\n- [ ] open\n- [x] done\n";
    const marks = scanNote(text);
    expect(of(marks, "bullet").map((m) => [text.slice(m.from, m.to), m.ordered])).toEqual([
      ["-", false], ["*", false], ["1.", true], ["-", false], ["-", false],
    ]);
    const tasks = of(marks, "task");
    expect(tasks.map((m) => [text.slice(m.from, m.to), m.checked])).toEqual([["[ ]", false], ["[x]", true]]);
  });
  it("reads [[links]] with heading and alias, and ![[embeds]]", () => {
    const text = "See [[Filter#Q|the filter]] and [[Plain]] and ![[Music/loop.wav|300]].";
    const marks = scanNote(text);
    const links = of(marks, "link");
    expect(links.map((m) => [m.target, m.heading, m.alias, text.slice(m.labelFrom, m.labelTo)])).toEqual([
      ["Filter", "Q", "the filter", "the filter"],
      ["Plain", "", "", "Plain"],
    ]);
    const embeds = of(marks, "embed");
    expect(embeds).toHaveLength(1);
    expect(embeds[0]).toMatchObject({ target: "Music/loop.wav", alias: "300", lineEnd: text.length });
    expect(text.slice(embeds[0]!.from, embeds[0]!.to)).toBe("![[Music/loop.wav|300]]");
  });
  it("reads tags but not headings, digits or code", () => {
    const text = "# Not #tag\nWork on #synth and #build-log, not #123 or C#.\n`#nope` and [[a#b]]";
    expect(of(scanNote(text), "tag").map((m) => m.tag)).toEqual(["synth", "build-log"]);
  });
  it("ignores everything inside fenced and inline code", () => {
    const text = "```\n[[a]] #t **b**\n```\n`[[b]]` and [[c]]";
    const marks = scanNote(text);
    expect(of(marks, "link").map((m) => m.target)).toEqual(["c"]);
    expect(of(marks, "fence")).toHaveLength(3);
    expect(of(marks, "code")).toHaveLength(1);
    expect(of(marks, "emphasis")).toHaveLength(0);
  });
  it("reads emphasis without confusing bold and italic", () => {
    const text = "**bold** and *it* and _it2_ and ~~gone~~ and 2*3*4";
    const e = of(scanNote(text), "emphasis").map((m) => [m.style, text.slice(m.from, m.to)]);
    expect(e).toContainEqual(["bold", "**bold**"]);
    expect(e).toContainEqual(["italic", "*it*"]);
    expect(e).toContainEqual(["italic", "_it2_"]);
    expect(e).toContainEqual(["strike", "~~gone~~"]);
  });
  it("reads quotes and images, and handles CRLF", () => {
    const text = "> quoted\r\n![alt](pics/a.png)\r\n";
    const marks = scanNote(text);
    expect(of(marks, "quote")).toHaveLength(1);
    expect(of(marks, "image")[0]).toMatchObject({ url: "pics/a.png", alt: "alt" });
  });
  it("gives offsets that index the original text", () => {
    const text = "line one\n\n- [[x]] #t";
    const link = of(scanNote(text), "link")[0]!;
    expect(text.slice(link.from, link.to)).toBe("[[x]]");
    const tag = of(scanNote(text), "tag")[0]!;
    expect(text.slice(tag.from, tag.to)).toBe("#t");
  });
});
