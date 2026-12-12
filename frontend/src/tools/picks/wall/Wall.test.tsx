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

  it("marks where a set begins", () => {
    wall({ setStarts: [0, 10] });
    expect(document.querySelectorAll("[data-setstart]").length).toBeGreaterThan(0);
    expect(document.querySelector("[data-pos='10']")?.hasAttribute("data-setstart")).toBe(true);
  });
});
