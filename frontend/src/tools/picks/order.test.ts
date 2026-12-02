import { describe, expect, it } from "vitest";
import { flatDoc } from "./fixtures";
import { addLabel, addLabelProblem, deleteLabel, editLabel, FAV, hasLabel, labelId, labelsOf, MAX_LABELS, setLabel, toggleLabel, withLabel } from "./labels";
import type { Doc } from "./logic";
import { clearOrder, effectiveOrder, hasOwnOrder, moveBy, moveItems, moveToEdge, moveToPlace, placeOf, sortByOrder } from "./order";

const ord = (d: Doc) => [...effectiveOrder(d)];

describe("your order", () => {
  it("is shooting order, then the ranking's, then your own", () => {
    const d = flatDoc(5);
    expect(ord(d)).toEqual([0, 1, 2, 3, 4]);
    expect(hasOwnOrder(d)).toBe(false);
    const ranked: Doc = { ...d, rank: { ...({} as NonNullable<Doc["rank"]>), ranked: [3, 1], inGroup: [[4, 3, 1]] } };
    expect(ord(ranked)).toEqual([3, 1, 4, 0, 2]);
    const own: Doc = { ...ranked, order: [2, 2, 9, 0] };
    expect(ord(own)).toEqual([2, 0, 1, 3, 4]);
    expect(placeOf(own, 0)).toBe(1);
    expect(sortByOrder(own, [4, 0, 2])).toEqual([2, 0, 4]);
  });

  it("moves pictures before another, keeping their relative order", () => {
    const d = flatDoc(6);
    expect(ord(moveItems(d, [4], 1))).toEqual([0, 4, 1, 2, 3, 5]);
    expect(ord(moveItems(d, [5, 1], 0))).toEqual([1, 5, 0, 2, 3, 4]);
    expect(ord(moveItems(d, [0], null))).toEqual([1, 2, 3, 4, 5, 0]);
    // before one of the moving pictures: before the next one that stays
    expect(ord(moveItems(d, [1, 2], 2))).toEqual([0, 1, 2, 3, 4, 5]);
    const own = moveItems(d, [1], 2);
    expect(hasOwnOrder(own)).toBe(true);
    expect(moveItems(own, [1], 2)).toBe(own);
  });

  it("moves one place among the pictures on screen", () => {
    const d = flatDoc(6);
    const shown = [1, 3, 5];
    expect(ord(moveBy(d, [5], -1, shown))).toEqual([0, 1, 2, 5, 3, 4]);
    expect(ord(moveBy(d, [1], 1, shown))).toEqual([0, 2, 3, 1, 4, 5]);
    expect(moveBy(d, [1], -1, shown)).toBe(d);
    expect(moveBy(d, [5], 1, shown)).toBe(d);
    expect(ord(moveToEdge(d, [5], "top", shown))).toEqual([0, 5, 1, 2, 3, 4]);
    expect(ord(moveToEdge(d, [1], "bottom", shown))).toEqual([0, 2, 3, 4, 5, 1]);
    expect(ord(moveToEdge(d, [1], "bottom", [1, 3]))).toEqual([0, 2, 3, 1, 4, 5]);
    expect(ord(moveToPlace(d, [5], 2, shown))).toEqual([0, 1, 2, 5, 3, 4]);
    expect(ord(moveToPlace(d, [1], 99, shown))).toEqual([0, 2, 3, 4, 5, 1]);
  });

  it("clears back to the derived order", () => {
    const d = moveItems(flatDoc(3), [2], 0);
    expect(ord(clearOrder(d))).toEqual([0, 1, 2]);
    const plain = flatDoc(3);
    expect(clearOrder(plain)).toBe(plain);
  });
});

describe("labels", () => {
  it("toggles Favorite and the session's own labels", () => {
    let d = flatDoc(4);
    d = toggleLabel(d, [1, 2], FAV);
    expect(withLabel(d, FAV)).toEqual([1, 2]);
    d = toggleLabel(d, [1, 3], FAV); // not all have it: all on
    expect(withLabel(d, FAV)).toEqual([1, 2, 3]);
    d = toggleLabel(d, [1, 3], FAV); // all have it: all off
    expect(withLabel(d, FAV)).toEqual([2]);
    expect(setLabel(d, [0], "nope", true)).toBe(d);
  });

  it("adds, edits and deletes labels", () => {
    let d = flatDoc(3);
    expect(addLabelProblem(d, " ")).not.toBe("");
    expect(addLabelProblem(d, "favorite")).not.toBe("");
    const a = addLabel(d, "For the album");
    expect(a.id).toBe("for-the-album");
    d = setLabel(a.doc, [0, 2], a.id, true);
    expect(hasLabel(d.items[2], a.id)).toBe(true);
    expect(labelId(d, "For  the album!")).toBe("for-the-album-2");
    expect(labelsOf(d).map((l) => l.name)).toEqual(["Favorite", "For the album"]);
    d = editLabel(d, a.id, { name: "Album", color: "teal" });
    expect(labelsOf(d)[1]).toMatchObject({ name: "Album", color: "teal" });
    d = deleteLabel(d, a.id);
    expect(withLabel(d, a.id)).toEqual([]);
    expect(d.labels).toEqual([]);
    for (let k = 0; k < MAX_LABELS; k++) d = addLabel(d, `L${k}`).doc;
    expect(addLabel(d, "one more").id).toBe("");
  });
});
