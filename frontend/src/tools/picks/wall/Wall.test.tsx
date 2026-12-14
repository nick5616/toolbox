import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ ImageThumb: vi.fn(), WarmThumbs: vi.fn() }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FilesService: { ImageThumb: api.ImageThumb }, PicksService: { WarmThumbs: api.WarmThumbs } };
});
vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: 1180, height: 720 }) }));

import { clearThumbs } from "@/lib/thumbs";
import { flatDoc } from "../fixtures";
import { aspectOf } from "../rounds";
import { justify, rowHeightFor } from "./layout";
import { Wall } from "./Wall";

beforeEach(() => {
  clearThumbs();
  api.ImageThumb.mockReset().mockResolvedValue("data:image/jpeg;base64,AAAA");
  api.WarmThumbs.mockReset().mockResolvedValue(undefined);
});

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function wall(extra: Partial<React.ComponentProps<typeof Wall>> = {}) {
  const onVote = vi.fn();
  const doc = flatDoc(30);
  const marks = extra.marks ?? (() => 0 as const);
  const out = render(<Wall items={range(30)} doc={doc} marks={marks} mode="like" rows={3} onVote={onVote} {...extra} />);
  return { onVote, ...out };
}

describe("Wall", () => {
  it("the left half likes and the right half dislikes", () => {
    const { onVote } = wall();
    fireEvent.click(screen.getByRole("button", { name: "Like DSC00000" }));
    expect(onVote).toHaveBeenLastCalledWith(0, 1);
    fireEvent.click(screen.getByRole("button", { name: "Dislike DSC00000" }));
    expect(onVote).toHaveBeenLastCalledWith(0, -1);
  });

  it("clicking the half that is already on clears it", () => {
    const { onVote } = wall({ marks: (i) => (i === 0 ? 1 : i === 1 ? -1 : 0) });
    fireEvent.click(screen.getByRole("button", { name: "Like DSC00000" }));
    expect(onVote).toHaveBeenLastCalledWith(0, 0);
    fireEvent.click(screen.getByRole("button", { name: "Dislike DSC00001" }));
    expect(onVote).toHaveBeenLastCalledWith(1, 0);
  });

  it("keep / cut: everything starts kept, cutting and un-cutting", () => {
    const { onVote } = wall({ mode: "keep", marks: (i) => (i === 1 ? -1 : 1) });
    fireEvent.click(screen.getByRole("button", { name: "Keep DSC00000" }));
    expect(onVote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cut DSC00000" }));
    expect(onVote).toHaveBeenLastCalledWith(0, -1);
    fireEvent.click(screen.getByRole("button", { name: "Keep DSC00001" }));
    expect(onVote).toHaveBeenLastCalledWith(1, 1);
    fireEvent.click(screen.getByRole("button", { name: "Cut DSC00001" }));
    expect(onVote).toHaveBeenLastCalledWith(1, 0);
  });

  it("labels every tile with its name and mark", () => {
    wall({ marks: (i) => (i === 0 ? 1 : i === 1 ? -1 : 0) });
    expect(screen.getByRole("group", { name: "DSC00000, liked" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00001, disliked" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00002, not decided" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Like DSC00000" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("calls a cut photo cut and a kept one kept", () => {
    wall({ mode: "keep", marks: (i) => (i === 1 ? -1 : 1) });
    expect(screen.getByRole("group", { name: "DSC00000, kept" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00001, cut" })).toBeTruthy();
  });

  it("renders at most 200 tiles for 1,300 photos at any size", () => {
    const doc = flatDoc(1300);
    for (const rows of [1, 3, 5, 8]) {
      const { container, unmount } = render(<Wall items={range(1300)} doc={doc} marks={() => 0} mode="like" rows={rows} onVote={() => undefined} />);
      const n = container.querySelectorAll("[data-pos]").length;
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(200);
      unmount();
    }
  });

  it("uses one thumbnail tier for the whole wall and warms it", async () => {
    const { container } = wall({ sessionId: "s1" });
    const tier = Number(container.querySelector("[data-testid=wall]")?.getAttribute("data-tier"));
    expect([384, 640, 960, 1280, 1600]).toContain(tier);
    await vi.waitFor(() => expect(api.WarmThumbs).toHaveBeenCalledWith("s1", tier, range(30)));
  });

  it("holding Space peeks the hovered photo and releasing closes it", () => {
    wall();
    fireEvent.pointerEnter(screen.getByRole("group", { name: "DSC00003, not decided" }));
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(screen.getByTestId("rounds-peek").getAttribute("aria-label")).toContain("DSC00003");
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.queryByTestId("rounds-peek")).toBeNull();
  });

  it("Shift+Space keeps the peek open and the arrows step; Esc closes it", () => {
    wall();
    fireEvent.keyDown(window, { key: " ", code: "Space", shiftKey: true });
    expect(screen.getByTestId("rounds-peek").getAttribute("aria-label")).toContain("DSC00000");
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(screen.getByTestId("rounds-peek")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByTestId("rounds-peek").getAttribute("aria-label")).toContain("DSC00001");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("rounds-peek")).toBeNull();
  });

  it("the peek's halves vote too", () => {
    const { onVote } = wall();
    fireEvent.keyDown(window, { key: " ", code: "Space", shiftKey: true });
    const peek = screen.getByTestId("rounds-peek");
    fireEvent.click(peek.querySelector("button[aria-label^='Like']") as HTMLElement);
    expect(onVote).toHaveBeenLastCalledWith(0, 1);
  });

  it("moves the focus ring with the arrows (one tab stop)", () => {
    wall();
    const tabs = () => document.querySelectorAll("[data-pos][tabindex='0']");
    expect(tabs()).toHaveLength(1);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(document.querySelector("[data-pos='1']")?.getAttribute("tabindex")).toBe("0");
    expect(tabs()).toHaveLength(1);
  });

  it("a photo whose thumbnail fails is a placeholder that can't be voted on", async () => {
    api.ImageThumb.mockRejectedValue(new Error("gone"));
    wall();
    await act(async () => {
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(screen.getAllByText("File not found").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Like DSC00000" })).toBeNull();
  });

  it("reports the top photo and how far it has been seen", () => {
    vi.useFakeTimers();
    const onSeen = vi.fn();
    const onTop = vi.fn();
    wall({ onSeen, onTopItemChange: onTop });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onTop).toHaveBeenCalledWith(0);
    expect(onSeen).toHaveBeenCalled();
    expect(onSeen.mock.calls[0]?.[0]).toBeGreaterThan(0);
    vi.useRealTimers();
  });

  describe("mass operations", () => {
    // jsdom has no layout: the scroll area sits at (0, 0), so client points are wall points.
    const doc = flatDoc(30);
    const layout = justify(range(30).map((i) => aspectOf(doc, i)), 1180, rowHeightFor(3, 720));
    const centre = (pos: number): { clientX: number; clientY: number } => {
      for (const r of layout) for (const t of r.tiles) if (t.index === pos) return { clientX: t.left + t.width / 2, clientY: r.top + r.height / 2 };
      throw new Error("no tile");
    };
    const leftOf = (pos: number) => ({ ...centre(pos), clientX: centre(pos).clientX - 20 });
    const rightOf = (pos: number) => ({ ...centre(pos), clientX: centre(pos).clientX + 20 });
    const scroller = () => screen.getByTestId("wall-scroll");
    const down = (name: string, at: { clientX: number; clientY: number }) => fireEvent.pointerDown(screen.getByRole("button", { name }), { button: 0, pointerId: 1, ...at });
    const move = (at: { clientX: number; clientY: number }) => fireEvent.pointerMove(scroller(), { pointerId: 1, ...at });
    const up = (at: { clientX: number; clientY: number }) => fireEvent.pointerUp(scroller(), { pointerId: 1, ...at });

    function massWall(extra: Partial<React.ComponentProps<typeof Wall>> = {}) {
      const onVoteMany = vi.fn();
      const out = wall({ onVoteMany, getAnchor: () => -1, ...extra });
      return { onVoteMany, ...out };
    }

    it("has three photos in a row at 3 rows (the test's geometry)", () => {
      expect(layout[0]?.tiles.length).toBeGreaterThanOrEqual(3);
    });

    it("dragging across three photos marks all three in one batch", () => {
      const { onVoteMany, onVote } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(1));
      // the marks show at once, before anything reaches the store
      expect(screen.getByRole("group", { name: "DSC00001, liked" })).toBeTruthy();
      expect(onVoteMany).not.toHaveBeenCalled();
      move(centre(2));
      up(centre(2));
      expect(onVoteMany).toHaveBeenCalledTimes(1);
      expect(onVoteMany).toHaveBeenCalledWith([0, 1, 2], 1, 2);
      expect(onVote).not.toHaveBeenCalled();
    });

    it("a fast sweep doesn't skip the photos in between", () => {
      const { onVoteMany } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(2)); // one jump over photo 1
      up(centre(2));
      expect(onVoteMany).toHaveBeenCalledWith([0, 1, 2], 1, 2);
    });

    it("going back over a photo doesn't toggle it", () => {
      const { onVoteMany } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(2));
      move(centre(1));
      move(centre(2));
      up(centre(2));
      expect(onVoteMany).toHaveBeenCalledWith([0, 1, 2], 1, 2);
    });

    it("the right half paints dislikes", () => {
      const { onVoteMany } = massWall();
      down("Dislike DSC00000", rightOf(0));
      move(centre(1));
      up(centre(1));
      expect(onVoteMany).toHaveBeenCalledWith([0, 1], -1, 1);
    });

    it("starting on a photo already marked with that half paints clear", () => {
      const { onVoteMany } = massWall({ marks: (i) => (i === 0 ? 1 : 0) });
      down("Like DSC00000", leftOf(0));
      move(centre(1));
      up(centre(1));
      expect(onVoteMany).toHaveBeenCalledWith([0, 1], 0, 1);
    });

    it("keep / cut: dragging with Keep un-cuts, with Cut cuts", () => {
      const { onVoteMany } = massWall({ mode: "keep", marks: (i) => (i === 1 ? -1 : 1) });
      down("Cut DSC00000", rightOf(0));
      move(centre(2));
      up(centre(2));
      expect(onVoteMany).toHaveBeenLastCalledWith([0, 1, 2], -1, 2);
      down("Keep DSC00000", leftOf(0));
      move(centre(1));
      up(centre(1));
      expect(onVoteMany).toHaveBeenLastCalledWith([0, 1], 1, 1);
    });

    it("a plain click stays a single vote; so does a wobble under 4 px", () => {
      const { onVoteMany, onVote } = massWall();
      const at = leftOf(0);
      down("Like DSC00000", at);
      move({ clientX: at.clientX + 2, clientY: at.clientY + 1 });
      up({ clientX: at.clientX + 2, clientY: at.clientY + 1 });
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00000" }));
      expect(onVoteMany).not.toHaveBeenCalled();
      expect(onVote).toHaveBeenCalledTimes(1);
      expect(onVote).toHaveBeenCalledWith(0, 1);
    });

    it("the click that ends a drag is not a vote", () => {
      const { onVote } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(1));
      up(centre(1));
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00000" }));
      expect(onVote).not.toHaveBeenCalled();
    });

    it("Escape drops the marks being painted", () => {
      const { onVoteMany } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(2));
      expect(screen.getByRole("group", { name: "DSC00002, liked" })).toBeTruthy();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.getByRole("group", { name: "DSC00002, not decided" })).toBeTruthy();
      up(centre(2));
      expect(onVoteMany).not.toHaveBeenCalled();
    });

    it("a cancelled pointer drops them too", () => {
      const { onVoteMany } = massWall();
      down("Like DSC00000", leftOf(0));
      move(centre(1));
      fireEvent.pointerCancel(scroller(), { pointerId: 1 });
      up(centre(1));
      expect(onVoteMany).not.toHaveBeenCalled();
      expect(screen.getByRole("group", { name: "DSC00001, not decided" })).toBeTruthy();
    });

    it("the middle button doesn't paint, and a read-only wall has nothing to paint", () => {
      const { onVoteMany } = massWall();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Like DSC00000" }), { button: 1, pointerId: 1, ...leftOf(0) });
      move(centre(2));
      up(centre(2));
      expect(onVoteMany).not.toHaveBeenCalled();
    });

    it("a read-only wall has no halves to paint from", () => {
      wall({ readOnly: true, onVoteMany: vi.fn() });
      expect(document.querySelectorAll("[data-half]").length).toBe(0);
    });

    it("Shift+click marks everything between the last marked photo and this one", () => {
      const { onVoteMany, onVote } = massWall({ getAnchor: () => 1 });
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00004" }), { shiftKey: true });
      expect(onVoteMany).toHaveBeenCalledWith([1, 2, 3, 4], 1, 4);
      fireEvent.click(screen.getByRole("button", { name: "Dislike DSC00000" }), { shiftKey: true });
      expect(onVoteMany).toHaveBeenLastCalledWith([0, 1], -1, 0);
      expect(onVote).not.toHaveBeenCalled();
    });

    it("Shift+click works backwards in wall order", () => {
      const { onVoteMany } = massWall({ getAnchor: () => 5 });
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00002" }), { shiftKey: true });
      expect(onVoteMany).toHaveBeenCalledWith([2, 3, 4, 5], 1, 2);
    });

    it("Shift+click with no anchor (or on the anchor) is a click", () => {
      const { onVoteMany, onVote } = massWall({ getAnchor: () => -1 });
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00004" }), { shiftKey: true });
      expect(onVote).toHaveBeenLastCalledWith(4, 1);
      expect(onVoteMany).not.toHaveBeenCalled();
    });

    it("reports the photos at least half on screen", () => {
      const onVisible = vi.fn();
      wall({ onVisible });
      const list = onVisible.mock.calls.at(-1)?.[0] as number[];
      const rowsShown = layout.filter((r) => Math.min(r.top + r.height, 720) - r.top >= r.height / 2).flatMap((r) => r.tiles.map((t) => t.index));
      expect(list).toEqual(rowsShown);
      expect(list.length).toBeGreaterThanOrEqual(9);
      expect(list.length).toBeLessThan(30);
    });
  });

  describe("super likes", () => {
    it("the far-left strip super likes; again leaves a plain like; the like half on a star also leaves a plain like", () => {
      const { onVote, rerender } = wall({ starOf: () => 0 });
      fireEvent.click(screen.getByRole("button", { name: "Super like DSC00000" }));
      expect(onVote).toHaveBeenLastCalledWith(0, 1, true);
      const doc = flatDoc(30);
      const marks = (i: number) => (i === 0 ? 1 : 0) as -1 | 0 | 1;
      rerender(<Wall items={range(30)} doc={doc} marks={marks} starOf={(i) => (i === 0 ? 2 : 0)} mode="like" rows={3} onVote={onVote} />);
      fireEvent.click(screen.getByRole("button", { name: "Super like DSC00000" }));
      expect(onVote).toHaveBeenLastCalledWith(0, 1, false);
      fireEvent.click(screen.getByRole("button", { name: "Like DSC00000" }));
      expect(onVote).toHaveBeenLastCalledWith(0, 1, false);
    });

    it("shows the blue star for this round and earlier ones, and no strip without starOf", () => {
      wall({ starOf: (i) => (i === 1 ? 2 : i === 2 ? 1 : 0) });
      expect(document.querySelector("[data-pos='1'] [data-testid='super-star']")).toBeTruthy();
      expect(document.querySelector("[data-pos='2'] [data-testid='super-star']")).toBeTruthy();
      expect(document.querySelector("[data-pos='0'] [data-testid='super-star']")).toBeNull();
      expect(screen.getByRole("button", { name: "Super like DSC00001" }).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByRole("button", { name: "Super like DSC00002" }).getAttribute("aria-pressed")).toBe("false");
    });

    it("no super strip without starOf or on a read-only wall", () => {
      const { unmount } = wall();
      expect(screen.queryByRole("button", { name: "Super like DSC00000" })).toBeNull();
      unmount();
      wall({ starOf: () => 1, readOnly: true });
      expect(screen.queryByRole("button", { name: "Super like DSC00000" })).toBeNull();
      expect(document.querySelector("[data-pos='0'] [data-testid='super-star']")).toBeTruthy();
    });

    it("Shift+click on the strip super likes the range", () => {
      const onVoteMany = vi.fn();
      wall({ starOf: () => 0, onVoteMany, getAnchor: () => 1 });
      fireEvent.click(screen.getByRole("button", { name: "Super like DSC00003" }), { shiftKey: true });
      expect(onVoteMany).toHaveBeenCalledWith([1, 2, 3], 1, 3, true);
    });
  });

  describe("turning", () => {
    it("the turn buttons at the top middle call onRotate; none on read-only walls", () => {
      const onRotate = vi.fn();
      const { unmount } = wall({ onRotate });
      fireEvent.click(screen.getByRole("button", { name: "Turn DSC00000 right" }));
      expect(onRotate).toHaveBeenLastCalledWith(0, 1);
      fireEvent.click(screen.getByRole("button", { name: "Turn DSC00000 left" }));
      expect(onRotate).toHaveBeenLastCalledWith(0, -1);
      unmount();
      wall({ onRotate, readOnly: true });
      expect(screen.queryByRole("button", { name: "Turn DSC00000 right" })).toBeNull();
    });

    it("a turned photo lays out on its side and its picture is turned inside the tile", async () => {
      const doc = flatDoc(30);
      const it0 = doc.items[0];
      if (it0) it0.rot = 90;
      render(<Wall items={range(30)} doc={doc} marks={() => 0} mode="like" rows={3} onVote={() => undefined} />);
      const tile = document.querySelector<HTMLElement>("[data-pos='0']");
      const w = parseFloat(tile?.style.width ?? "0");
      const h = parseFloat(tile?.style.height ?? "0");
      expect(w / h).toBeCloseTo(aspectOf(doc, 0), 1);
      const img = await vi.waitFor(() => {
        const e = tile?.querySelector("img");
        if (!e) throw new Error("no img yet");
        return e;
      });
      expect(img.style.transform).toBe("rotate(90deg)");
      expect(parseFloat(img.style.width)).toBeCloseTo(h);
      expect(parseFloat(img.style.height)).toBeCloseTo(w);
    });
  });

  it("marks where a set begins", () => {
    wall({ setStarts: [0, 10] });
    expect(document.querySelectorAll("[data-setstart]").length).toBeGreaterThan(0);
    expect(document.querySelector("[data-pos='10']")?.hasAttribute("data-setstart")).toBe(true);
  });
});
