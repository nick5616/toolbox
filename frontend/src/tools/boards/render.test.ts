import { describe, expect, it } from "vitest";
import { blankTile, emptyBoard, type Doc, type Tile } from "./model";
import { exportBounds, fitScale, readableOn, renderBoard, wrapLines, type Ctx2D, type TileAssets, type Theme } from "./render";

const theme: Theme = { bg: "#000", card: "#111", line: "#222", text: "#fff", dim: "#999", signal: "#0af", font: "sans-serif" };

/** A 2D context that records what is called on it. */
function fakeCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(t, prop: string) {
      if (prop === "measureText") return (s: string) => ({ width: s.length * 7 });
      if (prop in t) return t[prop];
      return (...args: unknown[]) => {
        calls.push({ op: prop, args });
      };
    },
    set(t, prop: string, v) {
      t[prop] = v;
      return true;
    },
  }) as unknown as Ctx2D;
  return { ctx, calls };
}

const tile = (kind: Tile["kind"], patch: Partial<Tile> = {}): Tile => blankTile(kind as never, { x: 100, y: 100 }, patch);
const docOf = (...tiles: Tile[]): Doc => ({ ...emptyBoard(), tiles });
const measure = (s: string) => s.length * 10;

describe("wrapLines", () => {
  it("wraps on words", () => {
    expect(wrapLines("one two three four", 85, measure)).toEqual(["one two", "three", "four"]);
  });
  it("keeps paragraphs and breaks a word that is too long", () => {
    expect(wrapLines("ab\n\ncd", 100, measure)).toEqual(["ab", "", "cd"]);
    expect(wrapLines("abcdefghijkl", 50, measure)).toEqual(["abcde", "fghij", "kl"]);
  });
  it("cuts at the line limit with an ellipsis", () => {
    const l = wrapLines("a b c d e f g h", 20, measure, 2);
    expect(l).toHaveLength(2);
    expect(l[1]?.endsWith("…")).toBe(true);
  });
});

describe("export geometry", () => {
  it("is the tiles plus a margin, and null for an empty board", () => {
    expect(exportBounds(emptyBoard())).toBeNull();
    const d = docOf(tile("text", { x: 0, y: 0, w: 100, h: 50 }), tile("text", { x: 300, y: 200, w: 100, h: 100 }));
    expect(exportBounds(d, 10)).toEqual({ x: -10, y: -10, w: 420, h: 320 });
  });
  it("scales to the longest side, never past maxScale", () => {
    expect(fitScale({ x: 0, y: 0, w: 8000, h: 2000 }, 4096)).toBeCloseTo(0.512);
    expect(fitScale({ x: 0, y: 0, w: 100, h: 100 }, 4096)).toBe(2);
    expect(fitScale({ x: 0, y: 0, w: 100, h: 100 }, 480, 1)).toBe(1);
  });
  it("picks a readable label colour", () => {
    expect(readableOn("#ffffff")).toBe("#111111");
    expect(readableOn("#101820")).toBe("#ffffff");
  });
});

describe("renderBoard", () => {
  const assets = (loaded: string[]): TileAssets => ({
    async image(t) {
      loaded.push(t.path);
      return { width: 400, height: 200, close() {} } as unknown as ImageBitmap;
    },
    async note() {
      return { title: "A note", excerpt: "first line", exists: true };
    },
  });

  it("draws groups first, then tiles in order, then arrows, and loads each picture once", async () => {
    const group = tile("group", { id: "g", title: "Mood", x: 0, y: 0, w: 600, h: 400 });
    const a = tile("image", { id: "a", path: "/p/a.png", x: 20, y: 60, w: 200, h: 150 });
    const b = tile("text", { id: "b", text: "hello", x: 300, y: 60, w: 200, h: 100 });
    const sw = tile("swatch", { id: "s", colors: ["#ff0000", "#00ff00"], x: 20, y: 250, w: 200, h: 60 });
    const note = tile("note", { id: "n", path: "/n/Notes/x.md", x: 300, y: 200, w: 200, h: 100 });
    const doc: Doc = { ...docOf(group, a, b, sw, note), arrows: [{ id: "r", from: "a", to: "b", label: "then" }] };
    const loaded: string[] = [];
    const { ctx, calls } = fakeCtx();
    const bounds = exportBounds(doc) ?? { x: 0, y: 0, w: 1, h: 1 };
    await renderBoard(ctx, doc, { bounds, scale: 1, theme, assets: assets(loaded) });

    expect(loaded).toEqual(["/p/a.png"]);
    const texts = calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(texts).toContain("Mood");
    expect(texts).toContain("hello");
    expect(texts).toContain("A note");
    expect(texts).toContain("then");
    expect(texts).toContain("#FF0000");
    expect(texts.indexOf("Mood")).toBeLessThan(texts.indexOf("hello"));
    expect(texts.indexOf("hello")).toBeLessThan(texts.indexOf("then"));
    expect(calls.some((c) => c.op === "drawImage")).toBe(true);
    // The frame is translated so the bounds start at the canvas origin.
    expect(calls.find((c) => c.op === "translate")?.args).toEqual([-bounds.x, -bounds.y]);
  });

  it("stops when cancelled", async () => {
    const doc = docOf(tile("text", { text: "x" }), tile("text", { text: "y" }));
    const { ctx } = fakeCtx();
    const ac = new AbortController();
    ac.abort();
    await expect(renderBoard(ctx, doc, { bounds: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, theme, assets: assets([]), signal: ac.signal })).rejects.toThrow(/cancelled/i);
  });

  it("still draws a tile whose picture can't be loaded", async () => {
    const doc = docOf(tile("image", { path: "/gone/x.png", x: 0, y: 0, w: 100, h: 100 }));
    const { ctx, calls } = fakeCtx();
    await renderBoard(ctx, doc, { bounds: { x: 0, y: 0, w: 100, h: 100 }, scale: 1, theme, assets: { image: async () => null, note: async () => null } });
    expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toContain("x.png");
  });
});
