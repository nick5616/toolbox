import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, PicksService: { Save: vi.fn(), Load: vi.fn(), Suggest: vi.fn(), Export: vi.fn(), ListText: vi.fn(), Create: vi.fn(), Sessions: vi.fn(), DefaultExport: vi.fn() } };
});

import { flatDoc, makeDoc } from "./fixtures";
import type { Heat } from "./elim";
import { FAV, hasLabel } from "./labels";
import { NONE, PICKED, REJECTED, type Doc } from "./logic";
import { effectiveOrder } from "./order";
import { INSPECT_MAX_ZOOM, LINEUP_SIZES, defaultKept, lineupItemsOf, usePicks } from "./store";

const st = () => usePicks.getState();
const stateOf = (i: number) => st().doc!.items[i]!.state;
const order = () => [...effectiveOrder(st().doc!)];

function open(doc: Doc = flatDoc(8, 3)) {
  usePicks.setState({ id: "p1", dirty: false });
  st().openDoc("p1", doc);
}

beforeEach(() => {
  localStorage.clear();
  st().closeSession();
  st().setHover(-1);
});
afterEach(() => vi.useRealTimers());

describe("actTarget and shownList per mode", () => {
  it("loupe and grid: the cursor, and the cursor's setup", () => {
    open(makeDoc({ setups: 2, bursts: 2, per: 2 }));
    st().setCursor(5);
    expect(st().actTarget()).toBe(5);
    expect(st().shownList()).toEqual([4, 5, 6, 7]);
    st().setMode("grid");
    expect(st().actTarget()).toBe(5);
    expect(st().shownList()).toEqual([4, 5, 6, 7]);
  });

  it("hover wins over the mode's focus", () => {
    open();
    st().setCursor(2);
    st().setHover(6);
    expect(st().actTarget()).toBe(6);
    st().setHover(-1);
    expect(st().actTarget()).toBe(2);
  });

  it("compare: compareSet[compareFocus]", () => {
    open(makeDoc({ setups: 1, bursts: 2, per: 3 }));
    st().startCompare([0, 1, 2]);
    st().compareMove(1);
    expect(st().actTarget()).toBe(1);
    expect(st().shownList()).toEqual([0, 1, 2]);
  });

  it("narrow: -1 without hover, the pair as the list", () => {
    open();
    usePicks.setState({ mode: "narrow", pair: { a: 3, b: 4, ok: true } });
    expect(st().actTarget()).toBe(-1);
    expect(st().shownList()).toEqual([3, 4]);
    st().setHover(4);
    expect(st().actTarget()).toBe(4);
  });

  it("rank: the picture being placed, and the question's pictures", () => {
    open(flatDoc(6, 3));
    st().startRank(0);
    const q = st().rankQ!;
    expect(st().actTarget()).toBe(q.item);
    expect(st().shownList()).toEqual([q.item, q.against]);
  });

  it("elim: elimShown[elimFocus], -1 at the start screen and at a break", () => {
    open(makeDoc({ setups: 3, bursts: 10, per: 3, target: 5 }));
    st().startElimMode();
    expect(st().actTarget()).toBe(-1);
    expect(st().shownList()).toEqual([]);
    st().newElim({ target: 5, heatSize: 24, leaveOutRejected: true });
    const shown = st().elimShown;
    expect(shown.length).toBeGreaterThan(2);
    st().elimMoveFocus(2);
    expect(st().actTarget()).toBe(shown[2]);
    expect(st().shownList()).toEqual(shown);
    usePicks.setState({ elimHeat: null });
    expect(st().actTarget()).toBe(-1);
  });

  it("lineup: the focus, else the first shown picture", () => {
    open();
    st().startLineup("all");
    st().setHover(-1);
    expect(st().actTarget()).toBe(0);
    st().lineupSelect(3, "only");
    expect(st().actTarget()).toBe(3);
    expect(st().shownList()).toEqual(st().lineupItems());
  });

  it("the inspector's picture wins when it is open", () => {
    open();
    st().setHover(1);
    st().openInspect(4);
    expect(st().actTarget()).toBe(4);
  });
});

describe("picks, rejects and their undo", () => {
  it("togglePick: all picked unless all already are", () => {
    open();
    st().togglePick([1, 2]);
    expect([stateOf(1), stateOf(2)]).toEqual([PICKED, PICKED]);
    st().togglePick([1, 2, 3]); // 3 isn't picked: everything becomes picked
    expect(stateOf(3)).toBe(PICKED);
    st().togglePick([1, 2, 3]); // all are: none
    expect([stateOf(1), stateOf(2), stateOf(3)]).toEqual([NONE, NONE, NONE]);
  });

  it("toggleReject works the same way and Ctrl+Z takes a toggle back", () => {
    open();
    st().togglePick([0]);
    st().toggleReject([0, 1]);
    expect([stateOf(0), stateOf(1)]).toEqual([REJECTED, REJECTED]);
    expect(st().handleKey("z", { ctrl: true })).toBe(true);
    expect([stateOf(0), stateOf(1)]).toEqual([PICKED, NONE]);
    st().undoMark();
    expect(stateOf(0)).toBe(NONE);
  });

  it("a toggle that changes nothing leaves no undo entry", () => {
    open();
    st().togglePick([]);
    st().togglePick([99]);
    expect(st().undoMarks.length).toBe(0);
    expect(st().dirty).toBe(false);
  });
});

describe("labels", () => {
  it("toggleLabelOn puts Favorite on and off, and undo restores the labels", () => {
    open();
    st().toggleLabelOn([1, 2], FAV);
    expect(hasLabel(st().doc!.items[1], FAV) && hasLabel(st().doc!.items[2], FAV)).toBe(true);
    st().toggleLabelOn([2], FAV);
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(false);
    st().undoMark();
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(true);
    st().undoMark();
    expect(st().doc!.items[1]!.labels ?? []).toEqual([]);
    expect(st().dirty).toBe(true);
  });

  it("addLabel adds, applies and returns the id; undo takes both back", () => {
    open();
    const id = st().addLabel("For the album", undefined, [0, 3]);
    expect(id).toBe("for-the-album");
    expect(st().doc!.labels?.map((l) => l.id)).toEqual(["for-the-album"]);
    expect(hasLabel(st().doc!.items[3], id)).toBe(true);
    st().undoMark();
    expect(st().doc!.labels ?? []).toEqual([]);
    expect(st().doc!.items[3]!.labels ?? []).toEqual([]);
  });

  it("addLabel refuses a bad name and returns an empty id with no undo entry", () => {
    open();
    expect(st().addLabel("  ")).toBe("");
    expect(st().addLabel("Favorite")).toBe("");
    expect(st().undoMarks.length).toBe(0);
  });

  it("editLabel renames and Ctrl+Z restores the old name", () => {
    open();
    const id = st().addLabel("Print", "blue");
    st().editLabel(id, { name: "Prints", color: "red" });
    expect(st().doc!.labels![0]).toMatchObject({ name: "Prints", color: "red" });
    st().undoMark();
    expect(st().doc!.labels![0]).toMatchObject({ name: "Print", color: "blue" });
  });

  it("deleteLabel takes the label off every picture; undo brings both back", () => {
    open();
    const id = st().addLabel("Print", undefined, [1, 2]);
    st().toggleLabelOn([2], FAV);
    st().deleteLabel(id);
    expect(st().doc!.labels ?? []).toEqual([]);
    expect(hasLabel(st().doc!.items[1], id)).toBe(false);
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(true); // other labels stay
    st().undoMark();
    expect(st().doc!.labels?.map((l) => l.id)).toEqual([id]);
    expect(hasLabel(st().doc!.items[1], id) && hasLabel(st().doc!.items[2], id)).toBe(true);
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(true);
  });

  it("the label menu opens and closes", () => {
    open();
    st().openLabelMenu([1, 2]);
    expect(st().labelMenu).toEqual({ items: [1, 2] });
    st().closeLabelMenu();
    expect(st().labelMenu).toBeNull();
  });
});

describe("moves and your order", () => {
  it("moveItems changes the order and Ctrl+Z restores it (empty before the first move)", () => {
    open();
    expect(st().doc!.order ?? []).toEqual([]);
    st().moveItems([5], 0);
    expect(order().slice(0, 3)).toEqual([5, 0, 1]);
    st().moveItems([0], null);
    expect(order().at(-1)).toBe(0);
    st().handleKey("z", { ctrl: true });
    expect(order().slice(0, 3)).toEqual([5, 0, 1]);
    st().handleKey("z", { ctrl: true });
    expect(st().doc!.order ?? []).toEqual([]);
    expect(order()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("moveBy, moveToEdge and moveToPlace work within the pictures given", () => {
    open();
    st().moveBy([3], -1, [0, 1, 2, 3]);
    expect(order().slice(0, 4)).toEqual([0, 1, 3, 2]);
    st().moveToEdge([3], "top", [0, 1, 2, 3]);
    expect(order().slice(0, 4)).toEqual([3, 0, 1, 2]);
    st().moveToEdge([3], "bottom", [0, 1, 2, 3]);
    expect(order().slice(0, 4)).toEqual([0, 1, 2, 3]);
    st().moveToPlace([7], 2, [0, 1, 2, 3, 7]);
    expect(order().indexOf(7)).toBeLessThan(order().indexOf(1));
    expect(order().indexOf(7)).toBeGreaterThan(order().indexOf(0));
  });

  it("a move that changes nothing leaves no undo entry", () => {
    open();
    st().moveBy([0], -1, [0, 1, 2]); // already first
    expect(st().undoMarks.length).toBe(0);
  });

  it("useRankingOrder forgets the order, and Ctrl+Z gets it back", () => {
    open();
    st().moveItems([4], 0);
    const mine = order();
    st().useRankingOrder();
    expect(st().doc!.order ?? []).toEqual([]);
    expect(order()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    st().undoMark();
    expect(order()).toEqual(mine);
    // with no order of one's own there is nothing to forget
    st().undoMark();
    const before = st().undoMarks.length;
    st().useRankingOrder();
    expect(st().undoMarks.length).toBe(before);
  });

  it("undo restores the cursor and the mode of the entry", () => {
    open();
    st().setCursor(3);
    st().moveItems([3], 0);
    st().setCursor(6);
    st().setMode("grid");
    st().undoMark();
    expect(st().cursor).toBe(3);
    expect(st().mode).toBe("loupe");
  });
});

describe("Lineup", () => {
  it("startLineup defaults to picks when something is picked, else all", () => {
    open();
    st().startLineup();
    expect(st().mode).toBe("lineup");
    expect(st().lineupFilter).toBe("all");
    st().togglePick([5, 2]);
    st().startLineup();
    expect(st().lineupFilter).toBe("picks");
    expect(st().lineupItems()).toEqual([2, 5]);
    expect(st().lineupFocus).toBe(2);
    st().startLineup("rejected");
    expect(st().lineupFilter).toBe("rejected");
    expect(st().lineupFocus).toBe(-1);
  });

  it("filters: picks, all (not rejected), rejected, label:<id>", () => {
    open();
    st().togglePick([1]);
    st().toggleReject([2]);
    st().toggleLabelOn([3, 1], FAV);
    const id = st().addLabel("Print", undefined, [4]);
    const doc = st().doc!;
    expect(lineupItemsOf(doc, "picks")).toEqual([1]);
    expect(lineupItemsOf(doc, "all")).toEqual([0, 1, 3, 4, 5, 6, 7]);
    expect(lineupItemsOf(doc, "rejected")).toEqual([2]);
    expect(lineupItemsOf(doc, "label:fav")).toEqual([1, 3]);
    expect(lineupItemsOf(doc, `label:${id}`)).toEqual([4]);
    expect(lineupItemsOf(doc, "label:nope")).toEqual([]);
  });

  it("lists follow your order and the cache returns the same array for the same document and filter", () => {
    open();
    st().togglePick([1, 2, 3]);
    st().moveItems([3], 1);
    st().startLineup("picks");
    expect(st().lineupItems()).toEqual([3, 1, 2]);
    expect(st().lineupItems()).toBe(st().lineupItems());
    const picks = st().lineupItems();
    st().setLineupFilter("all");
    expect(st().lineupItems()).not.toBe(picks);
    st().setLineupFilter("picks");
    expect(st().lineupItems()).toBe(picks);
    st().togglePick([2]); // a new document: a new list
    expect(st().lineupItems()).not.toBe(picks);
  });

  it("the filter change clears the selection and keeps the focus inside the list", () => {
    open();
    st().togglePick([1, 2]);
    st().startLineup("picks");
    st().lineupSelect(1, "only");
    st().lineupSelect(2, "toggle");
    expect(st().lineupSel).toEqual([1, 2]);
    st().setLineupFilter("all");
    expect(st().lineupSel).toEqual([]);
    expect(st().lineupFocus).toBe(2); // still shown
    st().setLineupFilter("rejected");
    expect(st().lineupFocus).toBe(-1);
  });

  it("lineupSelect: only, toggle and range (from the anchor); items not shown are ignored", () => {
    open();
    st().startLineup("all");
    st().lineupSelect(2, "only");
    expect([st().lineupFocus, st().lineupSel]).toEqual([2, [2]]);
    st().lineupSelect(5, "toggle");
    expect(st().lineupSel).toEqual([2, 5]);
    st().lineupSelect(5, "toggle");
    expect(st().lineupSel).toEqual([2]);
    st().lineupSelect(2, "only");
    st().lineupSelect(4, "range");
    expect(st().lineupSel).toEqual([2, 3, 4]);
    expect(st().lineupFocus).toBe(4);
    st().lineupSelect(0, "range"); // the anchor stays at 2
    expect(st().lineupSel).toEqual([0, 1, 2]);
    st().toggleReject([6]);
    st().lineupSelect(6, "only"); // rejected: not in "all"
    expect(st().lineupFocus).toBe(0);
  });

  it("lineupMoveFocus stays inside the list; Shift extends the selection", () => {
    open();
    st().startLineup("all");
    st().lineupMoveFocus(-1);
    expect(st().lineupFocus).toBe(0);
    st().lineupMoveFocus(3);
    expect(st().lineupFocus).toBe(3);
    st().lineupMoveFocus(2, true);
    expect(st().lineupSel).toEqual([3, 4, 5]);
    st().lineupMoveFocus(-3, true);
    expect(st().lineupSel).toEqual([2, 3]);
    st().lineupMoveFocus(100);
    expect(st().lineupFocus).toBe(7);
    expect(st().lineupSel).toEqual([]);
  });

  it("setLineupSize snaps to the sizes and is remembered", () => {
    open();
    st().setLineupSize(250);
    expect(st().lineupSize).toBe(260);
    expect(localStorage.getItem("picks.lineupSize")).toBe("260");
    st().setLineupSize(1);
    expect(st().lineupSize).toBe(LINEUP_SIZES[0]);
    st().setLineupSize(Number.NaN);
    expect(st().lineupSize).toBe(180);
  });

  it("setMode away from lineup leaves its state alone", () => {
    open();
    st().startLineup("all");
    st().lineupSelect(3, "only");
    st().setMode("loupe");
    expect(st().lineupSel).toEqual([3]);
    expect(st().lineupFilter).toBe("all");
  });

  it("marks and moves act on the selection when the target is in it", () => {
    open();
    st().startLineup("all");
    st().lineupSelect(2, "only");
    st().lineupSelect(3, "toggle");
    expect(st().handleKey("p")).toBe(true);
    expect([stateOf(2), stateOf(3)]).toEqual([PICKED, PICKED]);
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[2], FAV) && hasLabel(st().doc!.items[3], FAV)).toBe(true);
    st().handleKey("4");
    expect([st().doc!.items[2]!.stars, st().doc!.items[3]!.stars]).toEqual([4, 4]);
    st().handleKey("{"); // to the top
    expect(order().slice(0, 2)).toEqual([2, 3]);
    st().handleKey("t");
    expect(st().labelMenu?.items).toEqual([2, 3]);
    // hover on a picture outside the selection: just that one
    st().setHover(6);
    st().handleKey("x");
    expect([stateOf(6), stateOf(2)]).toEqual([REJECTED, PICKED]);
  });
});

describe("the inspector", () => {
  it("openInspect sets the picture, the list (default shownList) and a fit view", () => {
    open(makeDoc({ setups: 2, bursts: 2, per: 2 }));
    st().setCursor(5);
    st().openInspect(5);
    expect(st().inspect).toBe(5);
    expect(st().inspectList).toEqual([4, 5, 6, 7]);
    expect(st().inspectView).toEqual({ zoom: 0, cx: 0.5, cy: 0.5 });
    st().openInspect(1, [0, 1]);
    expect(st().inspectList).toEqual([0, 1]);
    st().openInspect(3, [0, 1]); // not in the list: it is the list
    expect(st().inspectList).toEqual([3]);
    st().openInspect(99);
    expect(st().inspect).toBe(3);
  });

  it("inspectStep wraps at both ends and resets the view", () => {
    open();
    st().openInspect(1, [0, 1, 2]);
    st().setInspectView({ zoom: 2, cx: 0.2 });
    st().inspectStep(1);
    expect(st().inspect).toBe(2);
    expect(st().inspectView).toEqual({ zoom: 0, cx: 0.5, cy: 0.5 });
    st().inspectStep(1);
    expect(st().inspect).toBe(0);
    st().inspectStep(-1);
    expect(st().inspect).toBe(2);
  });

  it("closeInspect closes", () => {
    open();
    st().openInspect(1);
    st().closeInspect();
    expect(st().inspect).toBe(-1);
  });

  it("setInspectView clamps zoom to 0 or [1/64, max] and the centre to 0..1", () => {
    open();
    st().openInspect(1);
    st().setInspectView({ zoom: 100, cx: 2, cy: -1 });
    expect(st().inspectView).toEqual({ zoom: INSPECT_MAX_ZOOM, cx: 1, cy: 0 });
    st().setInspectView({ zoom: 0.0001 });
    expect(st().inspectView.zoom).toBe(1 / 64);
    st().setInspectView({ zoom: -3 });
    expect(st().inspectView.zoom).toBe(0);
    st().setInspectView({ zoom: Number.NaN, cx: Number.NaN });
    expect(st().inspectView).toEqual({ zoom: 0, cx: 1, cy: 0 });
  });

  it("its keys: arrows step, Space toggles fit and 100%, +/- zoom, marks, Esc and V close", () => {
    open();
    st().openInspect(2, [1, 2, 3]);
    expect(st().handleKey("ArrowRight")).toBe(true);
    expect(st().inspect).toBe(3);
    st().handleKey("ArrowLeft");
    expect(st().inspect).toBe(2);
    st().handleKey(" ", { anchor: { cx: 0.25, cy: 0.75 } });
    expect(st().inspectView).toEqual({ zoom: 1, cx: 0.25, cy: 0.75 });
    st().handleKey("+");
    expect(st().inspectView.zoom).toBe(1.5);
    st().handleKey("-");
    expect(st().inspectView.zoom).toBe(1);
    st().handleKey(" ");
    expect(st().inspectView.zoom).toBe(0);
    st().handleKey("p");
    expect(stateOf(2)).toBe(PICKED);
    st().handleKey("x");
    expect(stateOf(2)).toBe(REJECTED);
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(true);
    st().handleKey("3");
    expect(st().doc!.items[2]!.stars).toBe(3);
    st().handleKey("[");
    expect(order().indexOf(2)).toBeLessThan(order().indexOf(1));
    st().handleKey("}");
    expect(order().indexOf(2)).toBeGreaterThan(order().indexOf(3));
    st().handleKey("t");
    expect(st().labelMenu?.items).toEqual([2]);
    expect(st().handleKey("g")).toBe(false); // everything else is unused
    expect(st().mode).toBe("loupe");
    st().handleKey("v");
    expect(st().inspect).toBe(-1);
    st().openInspect(2);
    st().handleKey("Escape");
    expect(st().inspect).toBe(-1);
  });

  it("Ctrl+Z works with the inspector open", () => {
    open();
    st().openInspect(2);
    st().handleKey("p");
    st().handleKey("z", { ctrl: true });
    expect(stateOf(2)).toBe(NONE);
  });
});

describe("the key map", () => {
  it("loupe: F favourites the cursor (hover wins), T opens the menu, V the inspector, L Lineup", () => {
    open();
    st().setCursor(3);
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[3], FAV)).toBe(true);
    st().setHover(5);
    st().handleKey("F");
    expect(hasLabel(st().doc!.items[5], FAV)).toBe(true);
    st().handleKey("t");
    expect(st().labelMenu?.items).toEqual([5]);
    st().setHover(-1);
    st().handleKey("v");
    expect(st().inspect).toBe(3);
    st().closeInspect();
    expect(st().handleKey("l")).toBe(true);
    expect(st().mode).toBe("lineup");
  });

  it("loupe: P still picks and advances, and X, U and Space keep their meaning", () => {
    open(flatDoc(5));
    st().setHover(4); // hover doesn't redirect the loupe's own keys
    st().handleKey("p");
    expect(stateOf(0)).toBe(PICKED);
    expect(st().cursor).toBe(1);
    st().handleKey("x");
    expect(stateOf(1)).toBe(REJECTED);
    expect(st().cursor).toBe(2);
    st().handleKey("u");
    expect(stateOf(2)).toBe(NONE);
  });

  it("compare keeps P (choose) and 0-5 on the focused picture", () => {
    open(makeDoc({ setups: 1, bursts: 2, per: 3 }));
    st().startCompare([0, 1, 2]);
    st().handleKey("ArrowRight");
    st().handleKey("2");
    expect(st().doc!.items[1]!.stars).toBe(2);
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[1], FAV)).toBe(true);
    st().handleKey("p");
    expect(stateOf(1)).toBe(PICKED);
  });

  it("narrow: F, T and V need a hovered picture; L is not Lineup there", () => {
    open();
    usePicks.setState({ mode: "narrow", pair: { a: 1, b: 2, ok: true } });
    expect(st().handleKey("f")).toBe(false);
    st().setHover(2);
    expect(st().handleKey("f")).toBe(true);
    expect(hasLabel(st().doc!.items[2], FAV)).toBe(true);
    expect(st().handleKey("l")).toBe(false);
    expect(st().mode).toBe("narrow");
  });

  it("rank: arrows still answer, P and X mark the picture being placed, F favourites it", () => {
    open(flatDoc(6, 3));
    st().startRank(0);
    const item = st().rankQ!.item;
    expect(st().handleKey("ArrowLeft")).toBe(true);
    expect(st().doc!.rank!.answers.length).toBe(1);
    const next = st().rankQ!.item;
    st().handleKey("p");
    expect(stateOf(next)).toBe(PICKED);
    expect(st().rankQ!.item).toBe(next); // marking isn't an answer
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[next], FAV)).toBe(true);
    st().handleKey("x");
    expect(stateOf(next)).toBe(REJECTED);
    expect(item).not.toBe(-1);
  });

  it("rank: Ctrl+Z undoes the last mark when it was the last act, else the last answer", () => {
    open(flatDoc(6, 3));
    st().startRank(0);
    st().handleKey("ArrowLeft");
    st().handleKey("ArrowLeft");
    const item = st().rankQ!.item;
    st().handleKey("p");
    st().handleKey("z", { ctrl: true });
    expect(stateOf(item)).toBe(NONE);
    expect(st().doc!.rank!.answers.length).toBe(2);
    st().handleKey("z", { ctrl: true }); // now the answer
    expect(st().doc!.rank!.answers.length).toBe(1);
    st().handleKey("ArrowLeft");
    st().handleKey("p");
    st().handleKey("ArrowLeft"); // an answer after the mark: Ctrl+Z follows the answer
    const n = st().doc!.rank!.answers.length;
    st().handleKey("z", { ctrl: true });
    expect(st().doc!.rank!.answers.length).toBe(n - 1);
  });

  it("rank round: the selected card is the target", () => {
    open(flatDoc(12, 3));
    st().setRankPool(4);
    st().startRank(0);
    const q = st().rankQ!;
    expect(q.round).not.toBeNull();
    expect(st().actTarget()).toBe(q.round!.cards[st().roundSel]!.item);
    expect(st().shownList().length).toBe(q.round!.cards.length);
    st().handleKey("p");
    expect(stateOf(st().actTarget())).toBe(PICKED);
    expect(st().handleKey("Enter")).toBe(true); // the round's own keys stay
  });

  it("rank: L opens Lineup and Esc there goes back to the loupe on the focus", () => {
    open(flatDoc(6, 3));
    st().startRank(0);
    st().handleKey("l");
    expect(st().mode).toBe("lineup");
    st().lineupSelect(4, "only");
    st().handleKey("l");
    expect(st().mode).toBe("loupe");
    expect(st().cursor).toBe(4);
  });

  it("lineup: arrows move by 1 and by columns, Space opens the inspector, Enter the loupe", () => {
    open(flatDoc(10, 3));
    st().startLineup("all");
    usePicks.setState({ lineupCols: 4 });
    st().handleKey("ArrowRight");
    st().handleKey("ArrowDown");
    expect(st().lineupFocus).toBe(5);
    st().handleKey("ArrowDown", { shift: true });
    expect(st().lineupSel).toEqual([5, 6, 7, 8, 9]);
    st().handleKey("ArrowUp");
    expect(st().lineupFocus).toBe(5);
    st().handleKey(" ");
    expect(st().inspect).toBe(5);
    expect(st().inspectList).toEqual(st().lineupItems());
    st().closeInspect();
    st().handleKey("Enter");
    expect([st().mode, st().cursor]).toEqual(["loupe", 5]);
  });

  it("lineup: Ctrl+A selects all, Esc clears the selection first and then goes back, # opens the field", () => {
    open();
    st().startLineup("all");
    expect(st().handleKey("a", { ctrl: true })).toBe(true);
    expect(st().lineupSel.length).toBe(8);
    st().handleKey("Escape");
    expect(st().lineupSel).toEqual([]);
    expect(st().mode).toBe("lineup");
    st().handleKey("#");
    expect(st().lineupPlacing).toBe(true);
    st().handleKey("Escape");
    expect(st().lineupPlacing).toBe(false);
    st().handleKey("Escape");
    expect(st().mode).toBe("loupe");
    expect(st().handleKey("a", { ctrl: true })).toBe(false); // elsewhere Ctrl keys pass through
  });

  it("lineup: [ and ] move one place within the shown pictures, { and } to the edges", () => {
    open();
    st().startLineup("all");
    st().lineupSelect(3, "only");
    st().handleKey("[");
    expect(st().lineupItems().slice(0, 4)).toEqual([0, 1, 3, 2]);
    st().handleKey("]");
    st().handleKey("]");
    expect(st().lineupItems().slice(2, 5)).toEqual([2, 4, 3]);
    st().handleKey("[", { shift: true }); // Shift+[ arrives as "{"
    expect(st().lineupItems()[0]).toBe(3);
    st().handleKey("}");
    expect(st().lineupItems().at(-1)).toBe(3);
    st().handleKey("z", { ctrl: true });
    expect(st().lineupItems()[0]).toBe(3);
  });

  it("the free keys do nothing at the elimination start screen", () => {
    open(makeDoc({ setups: 3, bursts: 10, per: 3 }));
    st().startElimMode();
    expect(st().elimNew).toBe(true);
    expect(st().handleKey("f")).toBe(false);
    expect(st().handleKey("l")).toBe(false);
    expect(st().mode).toBe("elim");
  });
});

describe("elimination, freed", () => {
  const OPTS = { target: 5, heatSize: 24, leaveOutRejected: true };
  const bigDoc = () => makeDoc({ setups: 3, bursts: 10, per: 3, target: 5 });
  function start(doc = bigDoc()) {
    open(doc);
    st().startElimMode();
    st().newElim(OPTS);
  }

  it("elimShown is the heat's cards in your order and follows a move", () => {
    start();
    const heat = st().elimHeat!;
    expect([...st().elimShown].sort((a, b) => a - b)).toEqual([...heat.items].sort((a, b) => a - b));
    const last = st().elimShown.at(-1)!;
    st().moveItems([last], st().elimShown[0]!);
    expect(st().elimShown[0]).toBe(last);
    // Ctrl+Z puts it back
    st().handleKey("z", { ctrl: true });
    expect(st().elimShown.at(-1)).toBe(last);
  });

  it("the focus stays on the same card when it moves", () => {
    start();
    const card = st().elimShown[3]!;
    st().elimMoveFocus(3);
    st().handleKey("[");
    expect(st().elimShown.indexOf(card)).toBe(2);
    expect(st().elimFocus).toBe(2);
    st().handleKey("{");
    expect(st().elimFocus).toBe(0);
    expect(st().actTarget()).toBe(card);
  });

  it("Space toggles the focused card of elimShown, not of the pool order", () => {
    start();
    const last = st().elimShown.at(-1)!;
    st().moveItems([last], st().elimShown[0]!);
    st().elimAll(false);
    st().elimMoveFocus(-100);
    st().handleKey(" ");
    expect(st().elimKept).toEqual([last]);
  });

  it("P picks and keeps the card, X rejects and cuts it, unpicking leaves the keeping alone", () => {
    start();
    st().elimAll(false);
    const [a, b] = st().elimShown as [number, number];
    st().handleKey("p");
    expect(stateOf(a)).toBe(PICKED);
    expect(st().elimKept).toEqual([a]);
    st().elimMoveFocus(1);
    st().handleKey("p");
    expect(st().elimKept.sort((x, y) => x - y)).toEqual([a, b].sort((x, y) => x - y));
    st().handleKey("x");
    expect(stateOf(b)).toBe(REJECTED);
    expect(st().elimKept).toEqual([a]);
    st().elimMoveFocus(-1);
    st().handleKey("p"); // unpick
    expect(stateOf(a)).toBe(NONE);
    expect(st().elimKept).toEqual([a]);
  });

  it("hover decides which card P acts on", () => {
    start();
    st().elimAll(false);
    const c = st().elimShown[4]!;
    st().setHover(c);
    st().handleKey("p");
    expect(stateOf(c)).toBe(PICKED);
    expect(st().elimKept).toEqual([c]);
  });

  it("F favourites the card and Shift+F goes to the final", () => {
    start();
    const t = st().actTarget();
    st().handleKey("f");
    expect(hasLabel(st().doc!.items[t], FAV)).toBe(true);
    expect(st().elimState?.stage).toBe("sets");
    st().handleKey("m"); // skip to the merge: now the final can be reached
    expect(st().handleKey("F", { shift: true })).toBe(true);
    expect(st().elimHeat?.stage).toBe("final");
  });

  it("Space and Enter keep working (toggle, judge)", () => {
    start();
    st().elimAll(true);
    st().handleKey(" ");
    expect(st().elimKept.length).toBe(st().elimShown.length - 1);
    st().elimAll(true);
    expect(st().handleKey("Enter")).toBe(true);
    expect(st().doc!.elim!.entries.length).toBe(1);
  });

  it("defaultKept also keeps the picked cards", () => {
    const doc = flatDoc(10);
    doc.items[2] = { ...doc.items[2]!, state: PICKED };
    doc.items[7] = { ...doc.items[7]!, state: PICKED };
    const heat = (stage: Heat["stage"], quota: number): Heat => ({ stage, round: 0, cohort: 0, index: 1, count: 1, items: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], quota, roundSize: 10, roundKeep: quota });
    expect(defaultKept(heat("merge", 2))).toEqual([]);
    expect(defaultKept(heat("merge", 2), doc)).toEqual([2, 7]);
    expect(defaultKept(heat("final", 5), doc)).toEqual([2, 7]);
    expect(defaultKept(heat("merge", 6), doc)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(defaultKept(heat("sets", 1), doc).length).toBe(10);
  });

  it("a heat starts with its picked cards kept (the final)", () => {
    const doc = bigDoc();
    doc.items[4] = { ...doc.items[4]!, state: PICKED };
    start(doc);
    st().handleKey("m");
    st().handleKey("F", { shift: true });
    const heat = st().elimHeat!;
    expect(heat.stage).toBe("final");
    expect(heat.items).toContain(4);
    expect(st().elimKept).toEqual([4]);
  });

  it("elimChoose works mid-heat and drops the toggles", () => {
    start();
    const h0 = st().elimHeat!;
    st().elimAll(false);
    const other = h0.cohort === 0 ? 1 : 0;
    st().elimChoose(other);
    expect(st().elimPrefer).toBe(other);
    expect(st().elimHeat?.cohort).toBe(other);
    expect(st().elimKept.length).toBe(st().elimHeat!.items.length); // fresh defaults, not the old toggles
  });
});
