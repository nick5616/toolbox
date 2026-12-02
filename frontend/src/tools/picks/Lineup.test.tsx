import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PicksService: { Save: vi.fn().mockResolvedValue({}) },
    FilesService: { ImageThumb: vi.fn().mockResolvedValue("data:image/jpeg;base64,AAAA"), PickWith: vi.fn(), Stat: vi.fn() },
    MediaService: { URLFor: vi.fn(async (p: string) => `/media/t/${p}`) },
  };
});

import { ClickInHost } from "@/components";
import { Bottom } from "./Bar";
import { flatDoc } from "./fixtures";
import { Lineup, lineupCaret, lineupGeometry, lineupSlot } from "./Lineup";
import { PICKED, REJECTED, type Doc } from "./logic";
import { usePicks } from "./store";
import { beforeForSlot, edgeSpeed, slotFromRects } from "./useMoveDrag";

const SIZE = 180;
const CELL = SIZE + 8;
// The grid is 800 px wide when jsdom reports no size: floor((800 - 24 + 8) / 188) = 4 columns.
const COLS = 4;

/** Mouse events named like pointer events: jsdom's PointerEvent drops the coordinates. */
function pointer(type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number, target: EventTarget = window) {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  });
}

/** Makes the grid's origin (0, 0) so a client point is a point in the grid. */
function placeGrid() {
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = (w: number, h: number) => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
    return this.getAttribute("data-testid") === "lineup-inner" ? box(800, 600) : rect.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
  };
}

function withDoc(n: number, tweak: (d: Doc) => Doc = (d) => d): Doc {
  const doc = tweak(flatDoc(n));
  act(() => usePicks.getState().openDoc("p1", doc));
  return doc;
}

/** Opens Lineup on `order` (the shown pictures) with every store action that moves or selects replaced by a spy. */
function open(order: number[], over: Partial<ReturnType<typeof usePicks.getState>> = {}) {
  const spies = {
    moveItems: vi.fn(),
    moveToPlace: vi.fn(),
    lineupSelect: vi.fn(),
    setLineupFilter: vi.fn(),
    openInspect: vi.fn(),
    useRankingOrder: vi.fn(),
    lineupItems: () => order,
  };
  act(() => usePicks.setState({ ...spies, mode: "lineup", lineupFilter: "all", lineupSel: [], lineupFocus: -1, lineupSize: SIZE, ...over }));
  return spies;
}

let restore: (() => void) | null = null;
beforeEach(() => {
  window.localStorage.clear();
  usePicks.getState().closeSession();
  restore = placeGrid();
});
afterEach(() => {
  restore?.();
  usePicks.getState().closeSession();
});

const cards = () => screen.getAllByTestId("lineup-card");

describe("geometry", () => {
  it("fits columns and finds the insertion slot", () => {
    expect(lineupGeometry(800, SIZE, 10)).toEqual({ cols: COLS, cell: CELL, rows: 3 });
    expect(lineupGeometry(100, SIZE, 10).cols).toBe(1);
    // Left half of a card: before it; right half: after it.
    expect(lineupSlot(10, 10, SIZE, COLS, 10)).toBe(0);
    expect(lineupSlot(CELL + 150, 10, SIZE, COLS, 10)).toBe(2);
    // Second row, first card.
    expect(lineupSlot(10, CELL + 10, SIZE, COLS, 10)).toBe(4);
    // Past the last card of a short row: after the last card.
    expect(lineupSlot(3 * CELL + 150, 2 * CELL + 10, SIZE, COLS, 10)).toBe(10);
    expect(lineupSlot(0, 0, SIZE, COLS, 0)).toBeNull();
  });

  it("puts the caret in the gap before a card, or after the last one", () => {
    expect(lineupCaret(0, 10, COLS, SIZE)).toEqual({ left: -5, top: 0, height: SIZE });
    expect(lineupCaret(5, 10, COLS, SIZE)).toEqual({ left: CELL - 5, top: CELL, height: SIZE });
    expect(lineupCaret(10, 10, COLS, SIZE)).toEqual({ left: CELL + SIZE + 3, top: 2 * CELL, height: SIZE });
  });

  it("finds a slot among rectangles and scrolls near the edges", () => {
    const rects = [
      { left: 0, top: 0, width: 100, height: 100 },
      { left: 108, top: 0, width: 100, height: 100 },
      { left: 0, top: 108, width: 100, height: 100 },
    ];
    expect(slotFromRects(rects, 20, 20)).toBe(0);
    expect(slotFromRects(rects, 190, 20)).toBe(2);
    expect(slotFromRects(rects, 90, 200)).toBe(3);
    expect(slotFromRects([], 1, 1)).toBeNull();
    expect(edgeSpeed(10, 600)).toBeLessThan(0);
    expect(edgeSpeed(300, 600)).toBe(0);
    expect(edgeSpeed(590, 600)).toBeGreaterThan(0);
  });

  it("drops after the last shown card, ahead of the pictures the filter hides", () => {
    withDoc(6);
    // Shown: 0, 2, 4 (the others are hidden); the order is the shooting order.
    expect(beforeForSlot([0, 2, 4], 1, [0])).toBe(2);
    expect(beforeForSlot([0, 2, 4], 3, [0])).toBe(5); // after 4, before the hidden 5
    expect(beforeForSlot([0, 2, 5], 3, [5])).toBe(3); // the last that stays is 2; the hidden 3 follows it
    expect(beforeForSlot([0, 1, 2, 3, 4, 5], 6, [0])).toBeNull(); // nothing hidden after the last: the very end
  });
});

describe("Lineup", () => {
  it("draws the cards in your order with their places", () => {
    withDoc(8);
    open([3, 1, 2, 0]);
    render(<Lineup />);
    expect(cards().map((c) => c.getAttribute("data-item"))).toEqual(["3", "1", "2", "0"]);
    expect(cards().map((c) => c.getAttribute("data-place"))).toEqual(["1", "2", "3", "4"]);
    expect(within(cards()[0]!).getByText("1")).toBeTruthy();
    expect(usePicks.getState().lineupCols).toBe(COLS);
  });

  it("only mounts the rows near the viewport", () => {
    withDoc(2000);
    open(Array.from({ length: 2000 }, (_, i) => i));
    render(<Lineup />);
    // 600 px tall: 4 visible rows plus one on each side, 4 cards a row.
    expect(cards().length).toBeLessThan(40);
    expect(cards()[0]?.getAttribute("data-item")).toBe("0");
  });

  it("shows the filter chips with their counts and sets the filter", async () => {
    withDoc(6, (d) => ({
      ...d,
      labels: [{ id: "album", name: "For the album", color: "blue" }],
      items: d.items.map((it, i) => ({ ...it, state: i < 2 ? PICKED : i === 5 ? REJECTED : it.state, labels: i === 1 ? ["fav", "album"] : i === 3 ? ["album"] : [] })),
    }));
    const s = open([0, 1]);
    render(<Lineup />);
    const chips = screen.getAllByTestId("lineup-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["Picks2", "Favorites1", "For the album2", "All5", "Rejected1"]);
    await userEvent.click(screen.getByRole("button", { name: /For the album/ }));
    expect(s.setLineupFilter).toHaveBeenCalledWith("label:album");
    await userEvent.click(screen.getByRole("button", { name: /Favorites/ }));
    expect(s.setLineupFilter).toHaveBeenCalledWith("label:fav");
    await userEvent.click(screen.getByRole("button", { name: /Rejected/ }));
    expect(s.setLineupFilter).toHaveBeenCalledWith("rejected");
    expect(chips.find((c) => c.getAttribute("aria-pressed") === "true")?.textContent).toContain("All");
  });

  it("changes the card size", async () => {
    withDoc(4);
    open([0, 1]);
    const set = vi.fn();
    act(() => usePicks.setState({ setLineupSize: set }));
    render(<Lineup />);
    await userEvent.click(screen.getByRole("radio", { name: "XL" }));
    expect(set).toHaveBeenCalledWith(360);
  });

  it("selects: click, Ctrl-click and Shift-click, and opens the inspector on a double click", () => {
    withDoc(6);
    const s = open([0, 1, 2, 3]);
    render(<Lineup />);
    fireEvent.click(cards()[1]!);
    expect(s.lineupSelect).toHaveBeenLastCalledWith(1, "only");
    fireEvent.click(cards()[2]!, { ctrlKey: true });
    expect(s.lineupSelect).toHaveBeenLastCalledWith(2, "toggle");
    fireEvent.click(cards()[3]!, { shiftKey: true });
    expect(s.lineupSelect).toHaveBeenLastCalledWith(3, "range");
    fireEvent.doubleClick(cards()[2]!);
    expect(s.openInspect).toHaveBeenCalledWith(2, [0, 1, 2, 3]);
  });

  it("marks the focused and the selected cards and tells the store where the pointer is", () => {
    withDoc(6);
    open([0, 1, 2, 3], { lineupFocus: 2, lineupSel: [1, 2] });
    render(<Lineup />);
    expect(cards().map((c) => c.hasAttribute("data-selected"))).toEqual([false, true, true, false]);
    expect(cards().map((c) => c.hasAttribute("data-focused"))).toEqual([false, false, true, false]);
    fireEvent.pointerEnter(cards()[3]!);
    expect(usePicks.getState().hover).toBe(3);
    fireEvent.pointerLeave(cards()[3]!);
    expect(usePicks.getState().hover).toBe(-1);
  });

  it("drags a card to a new place: moveItems with the card the caret precedes", () => {
    withDoc(8);
    const s = open([0, 1, 2, 3, 4, 5]);
    render(<Lineup />);
    pointer("pointerdown", 20, 20, cards()[0]);
    // Under the threshold nothing starts.
    pointer("pointermove", 23, 22);
    expect(screen.queryByTestId("move-ghost")).toBeNull();
    // Over the right half of card 2: the caret goes after it, before card 3.
    pointer("pointermove", 2 * CELL + 150, 30);
    expect(screen.getByTestId("move-ghost")).toBeTruthy();
    expect(screen.getByTestId("move-caret")).toBeTruthy();
    pointer("pointerup", 2 * CELL + 150, 30);
    expect(s.moveItems).toHaveBeenCalledWith([0], 3);
    expect(screen.queryByTestId("move-ghost")).toBeNull();
  });

  it("drags the whole selection when the card is in it, and just the card otherwise", () => {
    withDoc(8);
    const s = open([0, 1, 2, 3, 4, 5], { lineupSel: [0, 1] });
    render(<Lineup />);
    pointer("pointerdown", 20, 20, cards()[1]);
    pointer("pointermove", 20, CELL + 30);
    expect(within(screen.getByTestId("move-ghost")).getByText("2")).toBeTruthy();
    pointer("pointerup", 20, CELL + 30); // left half of row 2, column 1: before card 4
    expect(s.moveItems).toHaveBeenLastCalledWith([0, 1], 4);
    // A card outside the selection drags alone.
    pointer("pointerdown", 3 * CELL + 20, 20, cards()[3]);
    pointer("pointermove", 20, 20);
    pointer("pointerup", 20, 20);
    expect(s.moveItems).toHaveBeenLastCalledWith([3], 0);
  });

  it("dropping after the last card sends null at the end of the whole order", () => {
    withDoc(4);
    const s = open([0, 1, 2, 3]);
    render(<Lineup />);
    pointer("pointerdown", 20, 20, cards()[0]);
    pointer("pointermove", 3 * CELL + 170, 20);
    pointer("pointerup", 3 * CELL + 170, 20);
    expect(s.moveItems).toHaveBeenCalledWith([0], null);
  });

  it("Esc cancels a drag, and a click after a drag does not select", () => {
    withDoc(8);
    const s = open([0, 1, 2, 3, 4, 5]);
    render(<Lineup />);
    pointer("pointerdown", 20, 20, cards()[0]);
    pointer("pointermove", 2 * CELL + 150, 30);
    expect(screen.getByTestId("move-ghost")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("move-ghost")).toBeNull();
    pointer("pointerup", 2 * CELL + 150, 30);
    expect(s.moveItems).not.toHaveBeenCalled();

    // A real drag swallows the click that follows the release.
    pointer("pointerdown", 20, 20, cards()[0]);
    pointer("pointermove", CELL + 30, 20);
    pointer("pointerup", CELL + 30, 20);
    fireEvent.click(cards()[0]!);
    expect(s.lineupSelect).not.toHaveBeenCalled();
  });

  it("a click without movement still selects", () => {
    withDoc(4);
    const s = open([0, 1, 2]);
    render(<Lineup />);
    pointer("pointerdown", 20, 20, cards()[0]);
    pointer("pointerup", 20, 20);
    fireEvent.click(cards()[0]!);
    expect(s.lineupSelect).toHaveBeenCalledWith(0, "only");
    expect(s.moveItems).not.toHaveBeenCalled();
  });

  it("card tools on a card act on the selection when the card is in it", async () => {
    withDoc(6);
    open([0, 1, 2], { lineupSel: [0, 1] });
    const togglePick = vi.fn();
    act(() => usePicks.setState({ togglePick }));
    render(<Lineup />);
    await userEvent.click(within(cards()[1]!).getByRole("button", { name: "Mark as pick" }));
    expect(togglePick).toHaveBeenCalledWith([0, 1]);
    await userEvent.click(within(cards()[2]!).getByRole("button", { name: "Mark as pick" }));
    expect(togglePick).toHaveBeenLastCalledWith([2]);
  });

  it("Move to place applies on Enter and Esc closes it", async () => {
    withDoc(8);
    const s = open([0, 1, 2, 3], { lineupPlacing: true, lineupFocus: 2 });
    act(() => usePicks.setState({ actTarget: () => 2 }));
    render(<Lineup />);
    const field = screen.getByRole("textbox", { name: "Place" });
    await userEvent.type(field, "1");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.submit(screen.getByRole("dialog", { name: "Move to place" }));
    expect(s.moveToPlace).toHaveBeenCalledWith([2], 1, [0, 1, 2, 3]);
    expect(usePicks.getState().lineupPlacing).toBe(false);

    act(() => usePicks.getState().setLineupPlacing(true));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Place" }), { key: "Escape" });
    expect(usePicks.getState().lineupPlacing).toBe(false);
  });

  it("says what to do when nothing is picked, and shows All", async () => {
    withDoc(4);
    const s = open([], { lineupFilter: "picks" });
    render(<Lineup />);
    expect(screen.getByText("Nothing is picked yet")).toBeTruthy();
    expect(screen.getByText(/Pick with P anywhere, or show All/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show All" }));
    expect(s.setLineupFilter).toHaveBeenCalledWith("all");
  });

  it("More: the order line, select all, labels", async () => {
    withDoc(4, (d) => ({ ...d, order: [3, 2, 1, 0] }));
    const s = open([3, 2, 1, 0]);
    render(<Lineup />);
    // No ranking: no "differs" line, but the order can be dropped from More.
    expect(screen.queryByTestId("lineup-differs")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /More/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Back to shooting order/ }));
    expect(s.useRankingOrder).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /More/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Select all/ }));
    expect(usePicks.getState().lineupSel).toEqual([3, 2, 1, 0]);
    await userEvent.click(screen.getByRole("button", { name: /More/ }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Labels…/ }));
    expect(screen.getByRole("dialog", { name: "Labels" })).toBeTruthy();
  });
});

describe("the bar in Lineup", () => {
  it("Pick, Reject and Stars act on the target; the filmstrip is hidden", async () => {
    withDoc(6);
    open([0, 1, 2], { lineupSel: [1, 2], lineupFocus: 1 });
    const togglePick = vi.fn();
    const toggleReject = vi.fn();
    const starsAt = vi.fn();
    act(() => usePicks.setState({ togglePick, toggleReject, starsAt, actTarget: () => 1 }));
    render(
      <ClickInHost>
        <Bottom />
      </ClickInHost>,
    );
    expect(screen.queryByTestId("filmstrip")).toBeNull();
    const pick = screen.getByRole("button", { name: /^Pick/ });
    expect(pick.getAttribute("aria-disabled")).toBeNull();
    await userEvent.click(pick);
    expect(togglePick).toHaveBeenCalledWith([1, 2]); // the target is in the selection
    await userEvent.click(screen.getByRole("button", { name: /^Reject/ }));
    expect(toggleReject).toHaveBeenCalledWith([1, 2]);
    await userEvent.click(screen.getByRole("button", { name: "3 stars" }));
    expect(starsAt).toHaveBeenCalledWith(1, 3);
    expect(screen.getByRole("button", { name: /^Note/ }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("button", { name: /^Lineup/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("the Lineup button opens it", async () => {
    withDoc(6);
    act(() => usePicks.setState({ mode: "loupe" }));
    const startLineup = vi.fn();
    act(() => usePicks.setState({ startLineup }));
    render(
      <ClickInHost>
        <Bottom />
      </ClickInHost>,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Lineup/ }));
    expect(startLineup).toHaveBeenCalled();
  });
});
