import { describe, expect, it } from "vitest";

import {
  addArrow,
  addTiles,
  alignTiles,
  arrowLine,
  blankTile,
  bringToFront,
  deleteTiles,
  distributeTiles,
  duplicateTiles,
  emptyBoard,
  fitView,
  groupAround,
  hitTile,
  kindOfFile,
  matchSize,
  MAX_TILES,
  mergeNewTiles,
  moveSet,
  moveTiles,
  panBy,
  placeAround,
  picturePaths,
  sanitizeBoard,
  sendToBack,
  setRect,
  tilesBounds,
  tilesInRect,
  toScreen,
  toWorld,
  zoomAt,
  type Doc,
  type Tile,
} from "./model";

const tile = (id: string, x: number, y: number, w = 100, h = 100, patch: Partial<Tile> = {}): Tile => ({
  ...blankTile("text", { x: 0, y: 0 }),
  id,
  x,
  y,
  w,
  h,
  ...patch,
});

const docOf = (...tiles: Tile[]): Doc => ({ ...emptyBoard(), tiles });
const ids = (...a: string[]) => new Set(a);

describe("kindOfFile", () => {
  it("sorts files into tiles", () => {
    expect(kindOfFile("C:\\a\\b.JPG")).toBe("image");
    expect(kindOfFile("/a/b.mov")).toBe("video");
    expect(kindOfFile("/a/b.flac")).toBe("audio");
    expect(kindOfFile("/a/Notes/b.md")).toBe("note");
    expect(kindOfFile("/a/b.zip")).toBeNull();
  });
});

describe("sanitizeBoard", () => {
  it("never leaves a null list or a zero zoom", () => {
    const b = sanitizeBoard({ version: 1, tiles: null, arrows: null, view: { x: 3, y: 4, zoom: 0 }, grid: "x" });
    expect(b.tiles).toEqual([]);
    expect(b.arrows).toEqual([]);
    expect(b.view).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(b.grid).toBe("dots");
  });
});

describe("tiles", () => {
  it("adds groups behind and other tiles in front, up to the limit", () => {
    const d = docOf(tile("a", 0, 0));
    const g = blankTile("group", { x: 0, y: 0 });
    const r = addTiles(d, [tile("b", 5, 5), g]);
    expect(r.doc.tiles.map((t) => t.kind)).toEqual(["group", "text", "text"]);
    expect(r.added).toBe(2);
    const full = docOf(...Array.from({ length: MAX_TILES }, (_, i) => tile(`t${i}`, 0, 0)));
    expect(addTiles(full, [tile("x", 0, 0)])).toEqual({ doc: full, added: 0 });
  });

  it("moves tiles, and a group takes its members along", () => {
    const g = tile("g", 0, 0, 400, 300, { kind: "group" });
    const inside = tile("in", 50, 100);
    const outside = tile("out", 900, 900);
    const d = docOf(g, inside, outside);
    const all = moveSet(d, ids("g"));
    expect([...all].sort()).toEqual(["g", "in"]);
    const moved = moveTiles(d, all, 10, -5);
    expect(moved.tiles.map((t) => [t.x, t.y])).toEqual([[10, -5], [60, 95], [900, 900]]);
    expect(moveTiles(d, all, 0, 0)).toBe(d);
  });

  it("keeps sizes within the limits", () => {
    const d = docOf(tile("a", 0, 0));
    const r = setRect(d, "a", { x: 1.4, y: 2.6, w: 2, h: 99999 });
    expect(r.tiles[0]).toMatchObject({ x: 1, y: 3, w: 16, h: 8000 });
  });

  it("deletes tiles with their arrows", () => {
    let d = docOf(tile("a", 0, 0), tile("b", 200, 0), tile("c", 400, 0));
    d = addArrow(addArrow(d, "a", "b"), "b", "c");
    const r = deleteTiles(d, ids("a"));
    expect(r.tiles.map((t) => t.id)).toEqual(["b", "c"]);
    expect(r.arrows).toHaveLength(1);
    expect(r.arrows[0]).toMatchObject({ from: "b", to: "c" });
  });

  it("orders tiles front and back, groups staying at the very back", () => {
    const d = docOf(tile("g", 0, 0, 10, 10, { kind: "group" }), tile("a", 0, 0), tile("b", 0, 0), tile("c", 0, 0));
    expect(bringToFront(d, ids("a")).tiles.map((t) => t.id)).toEqual(["g", "b", "c", "a"]);
    expect(sendToBack(d, ids("c")).tiles.map((t) => t.id)).toEqual(["g", "c", "a", "b"]);
    expect(bringToFront(d, ids("g"))).toBe(d);
  });

  it("duplicates tiles with the arrows between them", () => {
    let d = docOf(tile("a", 0, 0), tile("b", 200, 0), tile("c", 400, 0));
    d = addArrow(addArrow(d, "a", "b"), "b", "c");
    const r = duplicateTiles(d, ids("a", "b"), 20);
    expect(r.ids).toHaveLength(2);
    expect(r.doc.tiles).toHaveLength(5);
    expect(r.doc.arrows).toHaveLength(3);
    const copy = r.doc.tiles.find((t) => t.id === r.ids[0]);
    expect(copy).toMatchObject({ x: 20, y: 20 });
    expect(new Set(r.doc.tiles.map((t) => t.id)).size).toBe(5);
  });
});

describe("align and distribute", () => {
  const d = docOf(tile("a", 0, 0, 100, 50), tile("b", 300, 40, 50, 100), tile("c", 120, 200, 80, 80));
  const all = ids("a", "b", "c");

  it("aligns to the selection's edges", () => {
    expect(alignTiles(d, all, "left").tiles.map((t) => t.x)).toEqual([0, 0, 0]);
    expect(alignTiles(d, all, "right").tiles.map((t) => t.x)).toEqual([250, 300, 270]);
    expect(alignTiles(d, all, "top").tiles.map((t) => t.y)).toEqual([0, 0, 0]);
    expect(alignTiles(d, all, "bottom").tiles.map((t) => t.y)).toEqual([230, 180, 200]);
    expect(alignTiles(d, all, "center").tiles.map((t) => t.x)).toEqual([125, 150, 135]);
    expect(alignTiles(d, all, "middle").tiles.map((t) => t.y)).toEqual([115, 90, 100]);
  });

  it("needs two tiles to align and three to distribute", () => {
    expect(alignTiles(d, ids("a"), "left")).toBe(d);
    expect(distributeTiles(d, ids("a", "b"), "x")).toBe(d);
  });

  it("spaces tiles evenly between the outer two", () => {
    const r = distributeTiles(d, all, "x");
    // a 0-100, c 80 wide, b 300-350: gap = (350 - 230) / 2 = 60.
    expect(r.tiles.map((t) => t.x)).toEqual([0, 300, 160]);
  });

  it("matches width, height or both to the first tile", () => {
    expect(matchSize(d, ["a", "b", "c"], "w").tiles.map((t) => t.w)).toEqual([100, 100, 100]);
    expect(matchSize(d, ["b", "a"], "both").tiles.map((t) => [t.w, t.h])).toEqual([[50, 100], [50, 100], [80, 80]]);
    expect(matchSize(d, ["a"], "both")).toBe(d);
  });
});

describe("groups and arrows", () => {
  it("frames the selection with a titled group behind it", () => {
    const d = docOf(tile("a", 100, 100), tile("b", 300, 200));
    const r = groupAround(d, ids("a", "b"), "Palette ideas");
    expect(r).not.toBeNull();
    const g = r?.doc.tiles[0];
    expect(g).toMatchObject({ kind: "group", title: "Palette ideas" });
    // It wraps both tiles, with its title strip above.
    expect(g && g.x < 100 && g.y < 100 && g.x + g.w > 400 && g.y + g.h > 300).toBe(true);
    expect(groupAround(d, ids("zzz"), "x")).toBeNull();
  });

  it("refuses self arrows, duplicates (either way) and unknown tiles", () => {
    const d = docOf(tile("a", 0, 0), tile("b", 200, 0));
    expect(addArrow(d, "a", "a")).toBe(d);
    expect(addArrow(d, "a", "zzz")).toBe(d);
    const one = addArrow(d, "a", "b");
    expect(one.arrows).toHaveLength(1);
    expect(addArrow(one, "b", "a")).toBe(one);
  });

  it("draws an arrow from edge to edge", () => {
    const l = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 });
    expect(l).toEqual({ x1: 100, y1: 50, x2: 300, y2: 50 });
    const diag = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 300, w: 100, h: 100 });
    expect(diag.x1).toBeCloseTo(100);
    expect(diag.y1).toBeCloseTo(100);
    expect(diag.x2).toBeCloseTo(300);
  });
});

describe("hit testing", () => {
  const g = tile("g", 0, 0, 500, 400, { kind: "group" });
  const a = tile("a", 50, 100, 100, 100);
  const b = tile("b", 100, 150, 100, 100); // overlaps a, above it
  const d = docOf(g, a, b);

  it("finds the topmost tile", () => {
    expect(hitTile(d, 120, 170)).toBe("b");
    expect(hitTile(d, 60, 110)).toBe("a");
  });

  it("grabs a group only by its title strip or edge, so the inside stays free", () => {
    expect(hitTile(d, 300, 20)).toBe("g");
    expect(hitTile(d, 2, 200)).toBe("g");
    expect(hitTile(d, 300, 300)).toBeNull();
    expect(hitTile(d, 900, 900)).toBeNull();
  });

  it("marquee takes touched tiles and only wholly enclosed groups", () => {
    expect(tilesInRect(d, { x: 60, y: 110, w: 10, h: 10 })).toEqual(["a"]);
    expect(tilesInRect(d, { x: -10, y: -10, w: 700, h: 600 }).sort()).toEqual(["a", "b", "g"]);
  });
});

describe("the view", () => {
  it("converts both ways", () => {
    const v = { x: 100, y: 50, zoom: 2 };
    const s = toScreen(v, 130, 60);
    expect(s).toEqual({ x: 60, y: 20 });
    expect(toWorld(v, s.x, s.y)).toEqual({ x: 130, y: 60 });
  });

  it("zooms around the pointer", () => {
    const v = { x: 0, y: 0, zoom: 1 };
    const z = zoomAt(v, 2, 200, 100);
    expect(z.zoom).toBe(2);
    expect(toWorld(z, 200, 100)).toEqual(toWorld(v, 200, 100));
    expect(zoomAt({ ...v, zoom: 6 }, 2, 0, 0).zoom).toBe(6);
  });

  it("pans in screen pixels", () => {
    expect(panBy({ x: 0, y: 0, zoom: 2 }, 20, -10)).toEqual({ x: -10, y: 5, zoom: 2 });
  });

  it("fits a rect, never zooming a small one past 1x", () => {
    const small = fitView({ x: 0, y: 0, w: 100, h: 100 }, 1000, 800);
    expect(small.zoom).toBe(1);
    const big = fitView({ x: 0, y: 0, w: 4000, h: 2000 }, 1000, 800);
    expect(big.zoom).toBeCloseTo(0.226, 2);
    expect(fitView(null, 1000, 800)).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("merging and helpers", () => {
  it("appends only the tiles a job added", () => {
    const cur = docOf(tile("a", 0, 0));
    const fresh = addArrow(docOf(tile("a", 999, 999), tile("n1", 0, 300), tile("n2", 0, 600)), "n1", "n2");
    const m = mergeNewTiles(cur, fresh);
    expect(m.tiles.map((t) => [t.id, t.x])).toEqual([["a", 0], ["n1", 0], ["n2", 0]]);
    expect(m.arrows).toHaveLength(1);
    expect(mergeNewTiles(cur, cur)).toBe(cur);
  });

  it("lists the pictures, optionally only the selected ones", () => {
    const d = docOf(
      tile("a", 0, 0, 10, 10, { kind: "image", path: "/p/a.png" }),
      tile("b", 0, 0, 10, 10, { kind: "image", path: "/p/b.png" }),
      tile("c", 0, 0, 10, 10, { kind: "video", path: "/p/c.mp4" }),
    );
    expect(picturePaths(d)).toEqual(["/p/a.png", "/p/b.png"]);
    expect(picturePaths(d, ids("b", "c"))).toEqual(["/p/b.png"]);
    expect(picturePaths(d, ids())).toEqual(["/p/a.png", "/p/b.png"]);
  });

  it("measures bounds", () => {
    expect(tilesBounds([])).toBeNull();
    expect(tilesBounds([tile("a", 10, 20, 100, 50), tile("b", -30, 0, 10, 10)])).toEqual({ x: -30, y: 0, w: 140, h: 70 });
  });
});

describe("placeAround", () => {
  it("centres a row of new tiles on the point", () => {
    const out = placeAround([tile("a", 0, 0, 100, 50), tile("b", 0, 0, 100, 80)], { x: 1000, y: 500 }, 1400, 20);
    // Row is 220 wide and 80 tall.
    expect(out.map((t) => [t.x, t.y])).toEqual([[890, 460], [1010, 460]]);
  });

  it("wraps at the row width and leaves the originals alone", () => {
    const src = [tile("a", 0, 0, 300, 100), tile("b", 0, 0, 300, 100), tile("c", 0, 0, 300, 100)];
    const out = placeAround(src, { x: 0, y: 0 }, 650, 10);
    expect(out[2]?.y).toBeGreaterThan(out[0]?.y ?? 0);
    expect(out[1]?.y).toBe(out[0]?.y);
    expect(src[0]?.x).toBe(0);
    expect(placeAround([], { x: 5, y: 5 })).toEqual([]);
  });
});
