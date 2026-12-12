import { describe, expect, it } from "vitest";
import type { Face, GlamLook, Mood } from "@/glam/types";
import {
  MAX_STACK, NO_HISTORY, addToStack, applyLook, effectiveOf, emptyDoc, lookLabel, moveInStack, pickLabel, pushHistory, redoHistory,
  removeFromStack, resetEdit, sameLookAs, seedFor, tweak, undoHistory, withAmount,
} from "./doc";
import { compareOptions, gridOptions, moveOptions, saveOptions, stripOptions } from "./exports";
import { visibleCollections } from "./ui/Rail";
import { idleMoods, togglePick } from "./ui/Stage";

const look = (id: string, over: Partial<GlamLook> = {}): GlamLook => ({ v: 1, id, name: id.toUpperCase(), collection: "kawaii", blurb: "", tags: [], ...over });

describe("photo documents", () => {
  it("stacks up to four looks, dropping the oldest, and moves a repeated look to the top", () => {
    let d = applyLook(emptyDoc(), look("a"));
    for (const id of ["b", "c", "d", "e"]) d = addToStack(d, look(id));
    expect(d.stack.map((l) => l.id)).toEqual(["b", "c", "d", "e"]);
    expect(d.stack).toHaveLength(MAX_STACK);
    d = addToStack(d, look("b"));
    expect(d.stack.map((l) => l.id)).toEqual(["c", "d", "e", "b"]);
  });

  it("removes and reorders stack looks and clears Tweak edits when the stack changes", () => {
    let d = addToStack(addToStack(applyLook(emptyDoc(), look("a")), look("b")), look("c"));
    d = tweak(d, (l) => ({ ...l, blurb: "x" }));
    expect(d.edited).not.toBeNull();
    d = moveInStack(d, 0, 2);
    expect(d.stack.map((l) => l.id)).toEqual(["b", "c", "a"]);
    expect(d.edited).toBeNull();
    d = removeFromStack(d, 1);
    expect(d.stack.map((l) => l.id)).toEqual(["b", "a"]);
    expect(moveInStack(d, 5, 0)).toBe(d);
  });

  it("an edit replaces the effective look and Reset brings the stack back", () => {
    const base = applyLook(emptyDoc(), look("kitty"));
    const e = tweak(base, (l) => ({ ...l, skin: { smooth: 0.5, even: 0, glow: 0, keepTexture: 0.5, body: false } }));
    expect(effectiveOf(e)?.look.skin?.smooth).toBe(0.5);
    expect(lookLabel(e)).toBe("Edited: KITTY");
    const r = resetEdit(e);
    expect(effectiveOf(r)?.look.skin).toBeUndefined();
    expect(lookLabel(r)).toBe("KITTY");
    expect(tweak(emptyDoc(), (l) => l)).toEqual(emptyDoc());
  });

  it("clamps the Amount to 0..150 %", () => {
    const d = emptyDoc();
    expect(withAmount(d, 9).amount).toBe(1.5);
    expect(withAmount(d, -1).amount).toBe(0);
  });

  it("Same look for all keeps the other photo's own seed", () => {
    const a = { ...applyLook(emptyDoc(7), look("a")), amount: 0.7 };
    const b = sameLookAs(a, emptyDoc(99));
    expect(b.stack).toBe(a.stack);
    expect(b.amount).toBe(0.7);
    expect(b.seed).toBe(99);
  });

  it("seeds are stable per path", () => {
    expect(seedFor("C:/a.jpg")).toBe(seedFor("C:/a.jpg"));
    expect(seedFor("C:/a.jpg")).not.toBe(seedFor("C:/b.jpg"));
  });

  it("undo and redo walk the history", () => {
    const d0 = emptyDoc();
    const d1 = applyLook(d0, look("a"));
    const h1 = pushHistory(NO_HISTORY, d0);
    const u = undoHistory(h1, d1);
    expect(u?.doc).toBe(d0);
    const r = redoHistory(u!.history, u!.doc);
    expect(r?.doc).toBe(d1);
    expect(undoHistory(NO_HISTORY, d0)).toBeNull();
  });

  it("labels the face choice", () => {
    expect(pickLabel({ mode: "all", ids: [] })).toBe("Everyone");
    expect(pickLabel({ mode: "picked", ids: [1] })).toBe("Face 2");
    expect(pickLabel({ mode: "picked", ids: [0, 2] })).toBe("2 faces");
  });
});

describe("face chips", () => {
  it("toggling faces builds a picked set, and an empty set means everyone", () => {
    let p = togglePick({ mode: "all", ids: [] }, 1);
    expect(p).toEqual({ mode: "picked", ids: [1] });
    p = togglePick(p, 0);
    expect(p.ids).toEqual([0, 1]);
    p = togglePick(togglePick(p, 0), 1);
    expect(p).toEqual({ mode: "all", ids: [] });
  });
});

describe("rail overflow", () => {
  it("shows everything when the height is unknown or large, and fewer collections when short", () => {
    expect(visibleCollections(0, 15)).toBeNull();
    expect(visibleCollections(2000, 15)).toBeNull();
    const fit = visibleCollections(400, 15);
    expect(fit).not.toBeNull();
    expect(fit as number).toBeLessThan(15);
    expect(fit as number).toBeGreaterThanOrEqual(0);
    expect(visibleCollections(60, 15)).toBe(0);
  });
});

describe("export options", () => {
  const doc = { ...applyLook(emptyDoc(5), look("kitty")), amount: 0.8, pick: { mode: "picked" as const, ids: [1] } };
  it("Save sends the effective look, amount, seed and face pick", () => {
    const o = saveOptions(doc, "png");
    expect(o).toMatchObject({ amount: 0.8, seed: 5, format: "png", faces: { mode: "picked", ids: [1] } });
    expect(JSON.parse(o?.lookJson ?? "{}").id).toBe("kitty");
    expect(saveOptions(emptyDoc(), "same")).toBeNull();
  });
  it("a grid needs 4 to 16 looks and 2 to 4 columns", () => {
    const looks = Array.from({ length: 4 }, (_, i) => look(`l${i}`));
    expect(gridOptions(doc, "same", { looks: looks.slice(0, 3), cols: 3, labels: true })).toBeNull();
    const o = gridOptions(doc, "same", { looks, cols: 9, labels: false });
    expect(o?.action).toBe("grid");
    expect(o?.grid?.cols).toBe(4);
    expect(o?.grid?.looksJson).toHaveLength(4);
  });
  it("move, compare and strip carry their own settings", () => {
    expect(moveOptions(doc, "same", 99, true)?.move).toEqual({ seconds: 10, gif: true });
    expect(compareOptions(doc, "same", "split")?.compare).toEqual({ layout: "split" });
    expect(stripOptions(doc, "same", "x".repeat(60))?.strip?.text).toHaveLength(40);
  });
});

describe("reactions waiting for a mood", () => {
  const pose = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const face = (moods: Partial<Record<Mood, boolean>> = {}): Face => ({ box: [0, 0, 0.2, 0.2], score: 1, pts: new Float32Array(478 * 3), shapes: new Float32Array(52), pose, moods });
  const sticker = { art: "heart", anchor: "head-top", scale: 1, motion: "none", behind: false } as const;
  const winky = look("w", { reactions: [{ when: "wink", sticker }, { when: "kiss", sticker }] });

  it("names the moods when no face shows any of them", () => {
    expect(idleMoods(winky, [face(), face()])).toEqual(["wink", "kiss"]);
  });
  it("says nothing once one face shows one, without reactions or without faces", () => {
    expect(idleMoods(winky, [face(), face({ kiss: true })])).toEqual([]);
    expect(idleMoods(look("plain"), [face()])).toEqual([]);
    expect(idleMoods(winky, [])).toEqual([]);
    expect(idleMoods(null, [face()])).toEqual([]);
  });
});
