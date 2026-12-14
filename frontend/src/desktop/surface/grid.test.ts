import { describe, expect, it } from "vitest";
import { arrangeByName, cellAt, cellRect, columnOrder, freeCellNear, gridSize, hitsInRect, moveShortcuts, neighbour, placeShortcuts, rangeBetween, type Cell } from "./grid";

const size = { cols: 6, rows: 4 };
const lay = (o: Record<string, Cell>) => new Map(Object.entries(o));

describe("grid maths", () => {
  it("fits whole 88 × 84 cells and never fewer than one", () => {
    expect(gridSize({ w: 1000, h: 700 })).toEqual({ cols: 11, rows: 8 });
    expect(gridSize({ w: 1000, h: 700 }, 336)).toEqual({ cols: 7, rows: 8 });
    expect(gridSize({ w: 10, h: 10 })).toEqual({ cols: 1, rows: 1 });
  });

  it("maps cells to rects and points back to clamped cells", () => {
    expect(cellRect({ col: 1, row: 2 })).toEqual({ x: 96, y: 176, w: 88, h: 84 });
    expect(cellAt(100, 180, size)).toEqual({ col: 1, row: 2 });
    expect(cellAt(-50, -50, size)).toEqual({ col: 0, row: 0 });
    expect(cellAt(9999, 9999, size)).toEqual({ col: 5, row: 3 });
  });
});

describe("placeShortcuts", () => {
  it("keeps stored cells that are free", () => {
    const out = placeShortcuts([{ key: "a", col: 2, row: 1 }, { key: "b", col: 0, row: 0 }], size);
    expect(out.get("a")).toEqual({ col: 2, row: 1 });
    expect(out.get("b")).toEqual({ col: 0, row: 0 });
  });

  it("moves a collision to the next free cell down the column", () => {
    const out = placeShortcuts([{ key: "a", col: 0, row: 0 }, { key: "b", col: 0, row: 0 }, { key: "c", col: 0, row: 0 }], size);
    expect([...out.values()]).toEqual([{ col: 0, row: 0 }, { col: 0, row: 1 }, { col: 0, row: 2 }]);
  });

  it("pulls items from outside a smaller grid back in, without overlap", () => {
    const out = placeShortcuts([{ key: "a", col: 9, row: 9 }, { key: "b", col: 9, row: 2 }], { cols: 3, rows: 3 });
    expect(out.get("b")).toEqual({ col: 2, row: 2 });
    expect(out.get("a")).toEqual({ col: 3, row: 0 });
  });
});

describe("moveShortcuts", () => {
  it("moves the group together and keeps it inside the grid", () => {
    const l = lay({ a: { col: 0, row: 0 }, b: { col: 1, row: 0 }, c: { col: 3, row: 3 } });
    const out = moveShortcuts(l, new Set(["a", "b"]), -5, 2, size);
    expect(out.get("a")).toEqual({ col: 0, row: 2 });
    expect(out.get("b")).toEqual({ col: 1, row: 2 });
    expect(out.get("c")).toEqual({ col: 3, row: 3 });
  });

  it("pushes whatever sat in a target cell to the next free one", () => {
    const l = lay({ a: { col: 0, row: 0 }, b: { col: 1, row: 0 } });
    const out = moveShortcuts(l, new Set(["a"]), 1, 0, size);
    expect(out.get("a")).toEqual({ col: 1, row: 0 });
    expect(out.get("b")).toEqual({ col: 1, row: 1 });
  });
});

describe("selection helpers", () => {
  const l = lay({ a: { col: 0, row: 0 }, b: { col: 0, row: 1 }, c: { col: 1, row: 0 }, d: { col: 2, row: 2 } });

  it("orders column by column and ranges inclusively", () => {
    expect(columnOrder(l)).toEqual(["a", "b", "c", "d"]);
    expect(rangeBetween(l, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeBetween(l, "d", "b")).toEqual(["b", "c", "d"]);
  });

  it("rubber band hits the cells it meets", () => {
    expect(hitsInRect(l, { x: 0, y: 0, w: 20, h: 20 })).toEqual(["a"]);
    expect(hitsInRect(l, { x: 0, y: 0, w: 120, h: 120 }).sort()).toEqual(["a", "b", "c"]);
    expect(hitsInRect(l, { x: 600, y: 600, w: 5, h: 5 })).toEqual([]);
  });

  it("arrow keys go to the nearest item that way, else stay", () => {
    expect(neighbour(l, "a", "down")).toBe("b");
    expect(neighbour(l, "a", "right")).toBe("c");
    expect(neighbour(l, "c", "left")).toBe("a");
    expect(neighbour(l, "b", "right")).toBe("c");
    expect(neighbour(l, "a", "up")).toBe("a");
    expect(neighbour(l, "a", "left")).toBe("a");
  });

  it("arranges by name ignoring case, column by column", () => {
    const out = arrangeByName([{ key: "1", name: "zebra" }, { key: "2", name: "Apple" }, { key: "3", name: "mango" }], { cols: 5, rows: 2 });
    expect(out.get("2")).toEqual({ col: 0, row: 0 });
    expect(out.get("3")).toEqual({ col: 0, row: 1 });
    expect(out.get("1")).toEqual({ col: 1, row: 0 });
  });

  it("finds the nearest free cell for a new shortcut", () => {
    expect(freeCellNear(l, { col: 0, row: 0 }, size)).toEqual({ col: 0, row: 2 });
    expect(freeCellNear(l, { col: 5, row: 3 }, size)).toEqual({ col: 5, row: 3 });
  });
});
