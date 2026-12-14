import { CompletionContext } from "@codemirror/autocomplete";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { noteCompletions, type CompleteApi } from "./complete";
import { buildLive, LIVE_MAX_CHARS, type LiveContext } from "./live";

const ctx: LiveContext = { isResolved: (t) => t.toLowerCase() === "filter", embeds: { openNote: () => undefined } };

interface Piece {
  from: number;
  to: number;
  cls: string;
  replaced: boolean;
  block: boolean;
}

function pieces(set: DecorationSet): Piece[] {
  const out: Piece[] = [];
  set.between(0, 1e9, (from, to, d) => {
    const spec = d.spec as { class?: string; widget?: unknown; block?: boolean };
    out.push({ from, to, cls: spec.class ?? "", replaced: from !== to && spec.class === undefined && !d.spec.block, block: !!spec.block });
  });
  return out;
}

const stateAt = (doc: string, anchor: number) => EditorState.create({ doc, selection: EditorSelection.cursor(anchor) });

describe("live preview decorations", () => {
  it("hides the heading marker off the line and shows it on the line", () => {
    const doc = "# Title\n\nbody";
    const off = pieces(buildLive(stateAt(doc, doc.length), ctx).deco);
    expect(off.some((p) => p.cls.includes("cm-h1"))).toBe(true);
    expect(off.some((p) => p.from === 0 && p.to === 2 && p.replaced)).toBe(true);
    const on = pieces(buildLive(stateAt(doc, 3), ctx).deco);
    expect(on.some((p) => p.from === 0 && p.to === 2 && p.replaced)).toBe(false);
  });

  it("styles resolved and missing links differently and hides the brackets off the line", () => {
    const doc = "see [[Filter]] and [[Nope|alias]]\n\ntail";
    const off = pieces(buildLive(stateAt(doc, doc.length), ctx).deco);
    const links = off.filter((p) => p.cls.includes("cm-wikilink"));
    expect(links).toHaveLength(2);
    expect(links[0]!.cls).not.toContain("missing");
    expect(links[1]!.cls).toContain("missing");
    // [[ and ]] are hidden; for an alias the target and bar are hidden too.
    expect(off.filter((p) => p.replaced).map((p) => doc.slice(p.from, p.to))).toEqual(["[[", "]]", "[[Nope|", "]]"]);
    const on = pieces(buildLive(stateAt(doc, 6), ctx).deco);
    expect(on.some((p) => p.replaced)).toBe(false);
  });

  it("puts a block widget under a line that embeds a file or a picture", () => {
    const doc = "![[Music/loop.wav]]\n![alt](pics/a.png)\ntext";
    const blocks = pieces(buildLive(stateAt(doc, doc.length), ctx).deco).filter((p) => p.block);
    expect(blocks.map((b) => b.from)).toEqual([19, 38]);
  });

  it("turns tasks into checkboxes (always) and bullets into dots off the line", () => {
    const doc = "- [ ] a\n- [x] b\n- plain\n";
    const built = buildLive(stateAt(doc, doc.length), ctx);
    const rep = pieces(built.deco).filter((p) => p.replaced).map((p) => doc.slice(p.from, p.to));
    expect(rep.filter((r) => r === "[ ]" || r === "[x]")).toEqual(["[ ]", "[x]"]);
    expect(rep.filter((r) => r === "-")).toHaveLength(3);
    // The cursor can't land inside a checkbox.
    expect(pieces(built.atomic).length).toBeGreaterThanOrEqual(5);
  });

  it("leaves code alone and gives up on huge notes", () => {
    const doc = "```\n[[Filter]] #tag\n```\n";
    const out = pieces(buildLive(stateAt(doc, 0), ctx).deco);
    expect(out.filter((p) => p.cls.includes("cm-wikilink") || p.cls.includes("cm-tag"))).toEqual([]);
    expect(out.filter((p) => p.cls.includes("cm-fence"))).toHaveLength(3);
    const big = EditorState.create({ doc: "x".repeat(LIVE_MAX_CHARS + 1) });
    expect(pieces(buildLive(big, ctx).deco)).toEqual([]);
  });
});

const row = (path: string, title: string) => ({ path, title, mtime: 1, size: 1, daily: "", tags: [] });

function api(over: Partial<CompleteApi> = {}): CompleteApi {
  const rows = [row("Filter.md", "Filter"), row("Audio/Filter.md", "Filter (audio)")];
  return {
    search: vi.fn(async () => rows),
    headings: vi.fn(async () => ["Plan", "Q"]),
    tags: vi.fn(async () => [{ tag: "synth", count: 3 }]),
    resolve: (t) => (t.toLowerCase() === "filter" ? rows[0] : undefined),
    rows: () => rows,
    ...over,
  };
}

const at = (doc: string, pos = doc.length) => new CompletionContext(EditorState.create({ doc }), pos, false);

describe("note completions", () => {
  it("completes [[ with note names, the path form for shared names, and closes the brackets", async () => {
    const res = await noteCompletions(api())(at("see [[fil"));
    expect(res?.from).toBe(6);
    expect(res?.options.map((o) => o.apply)).toEqual(["Filter]]", "Audio/Filter]]"]);
  });

  it("doesn't add ]] when they are already there", async () => {
    const state = EditorState.create({ doc: "see [[fil]] x" });
    const res = await noteCompletions(api())(new CompletionContext(state, 9, false));
    expect(res?.options.map((o) => o.apply)).toEqual(["Filter", "Audio/Filter"]);
  });

  it("completes headings after #, for a note that exists", async () => {
    const a = api();
    const res = await noteCompletions(a)(at("[[Filter#"));
    expect(a.headings).toHaveBeenCalledWith("Filter.md");
    expect(res?.from).toBe(9);
    expect(res?.options.map((o) => o.label)).toEqual(["Plan", "Q"]);
    expect(await noteCompletions(api())(at("[[Nope#"))).toBeNull();
  });

  it("completes #tags only after whitespace and with a letter typed", async () => {
    const a = api();
    const res = await noteCompletions(a)(at("work on #sy"));
    expect(res?.from).toBe(9);
    expect(res?.options.map((o) => o.label)).toEqual(["synth"]);
    expect(await noteCompletions(a)(at("issue#12"))).toBeNull();
    expect(await noteCompletions(a)(at("# "))).toBeNull();
    expect(await noteCompletions(a)(at("#"))).toBeNull();
  });

  it("stays out of an alias", async () => {
    expect(await noteCompletions(api())(at("[[Filter|al"))).toBeNull();
  });
});
