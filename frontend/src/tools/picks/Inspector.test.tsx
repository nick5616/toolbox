import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FilesService: { ImageThumb: vi.fn(async () => "data:image/jpeg;base64,AAAA") },
    MediaService: { URLFor: vi.fn(async (p: string) => `/media/t/${p}`) },
  };
});

import { flatDoc } from "./fixtures";
import { Inspector, clampView, effectiveScale, fitScale, navigatorCentre, navigatorRect, panBy, pictureSize, toggleFit100, visibleRect, zoomAbout, type Dims } from "./Inspector";
import { PICKED } from "./logic";
import { INSPECT_MAX_ZOOM, usePicks } from "./store";

// A 4000 x 2000 picture in a 1000 x 500 box: fit scale 0.25.
const D: Dims = { iw: 4000, ih: 2000, bw: 1000, bh: 500 };
const FIT = { zoom: 0, cx: 0.5, cy: 0.5 };

describe("view maths", () => {
  it("fit scale is the smaller ratio and zoom 0 uses it", () => {
    expect(fitScale(D)).toBe(0.25);
    expect(fitScale({ ...D, bh: 100 })).toBe(0.05);
    expect(effectiveScale(FIT, D)).toBe(0.25);
    expect(effectiveScale({ zoom: 2, cx: 0.5, cy: 0.5 }, D)).toBe(2);
    expect(fitScale({ iw: 0, ih: 0, bw: 10, bh: 10 })).toBe(1);
  });

  it("at fit the whole picture fills the box", () => {
    const r = visibleRect(FIT, D);
    expect(r).toEqual({ sx: 0, sy: 0, sw: 4000, sh: 2000, dx: 0, dy: 0, dw: 1000, dh: 500 });
  });

  it("a picture smaller than the box is centred", () => {
    const r = visibleRect({ zoom: 1, cx: 0.5, cy: 0.5 }, { iw: 400, ih: 200, bw: 1000, bh: 500 });
    expect(r).toEqual({ sx: 0, sy: 0, sw: 400, sh: 200, dx: 300, dy: 150, dw: 400, dh: 200 });
  });

  it("at 100% shows a box-sized source rectangle around the centre", () => {
    const r = visibleRect({ zoom: 1, cx: 0.5, cy: 0.5 }, D);
    expect(r).toEqual({ sx: 1500, sy: 750, sw: 1000, sh: 500, dx: 0, dy: 0, dw: 1000, dh: 500 });
    const edge = visibleRect({ zoom: 1, cx: 0.125, cy: 0.5 }, D);
    expect(edge?.sx).toBe(0);
    expect(edge?.dx).toBe(0);
  });

  it("zooming about a point keeps the picture point under it", () => {
    const view = zoomAbout(FIT, D, 1, 250, 100);
    expect(view.zoom).toBe(1);
    // Before: the picture point under (250, 100) at scale .25 is (1000, 400).
    const r = visibleRect(view, D);
    expect(r).not.toBeNull();
    const under = { x: (r?.sx ?? 0) + 250 / 1, y: (r?.sy ?? 0) + 100 / 1 };
    expect(under.x).toBeCloseTo(1000, 5);
    expect(under.y).toBeCloseTo(400, 5);
  });

  it("zooming out to fit or below returns to fit; zooming in stops at the maximum", () => {
    expect(zoomAbout({ zoom: 1, cx: 0.3, cy: 0.4 }, D, 0.2, 10, 10)).toEqual(FIT);
    expect(zoomAbout(FIT, D, 1000, 500, 250).zoom).toBe(INSPECT_MAX_ZOOM);
  });

  it("Space / double-click toggles fit and 100% at the point", () => {
    const z = toggleFit100(FIT, D, 500, 250);
    expect(z.zoom).toBe(1);
    expect(z.cx).toBeCloseTo(0.5);
    expect(toggleFit100(z, D, 0, 0)).toEqual(FIT);
  });

  it("Space on a picture smaller than the box goes to twice the fit scale", () => {
    const small: Dims = { iw: 300, ih: 200, bw: 900, bh: 600 };
    expect(toggleFit100(FIT, small, 450, 300).zoom).toBeCloseTo(6);
  });

  it("clamps the pan so the picture never leaves the box", () => {
    const v = clampView({ zoom: 1, cx: -3, cy: 9 }, D);
    expect(v.cx).toBeCloseTo(0.125); // half a box (500) of 4000 px
    expect(v.cy).toBeCloseTo(0.875); // 250 of 2000
    const small = clampView({ zoom: 1, cx: 0.1, cy: 0.9 }, { iw: 400, ih: 200, bw: 1000, bh: 500 });
    expect(small).toEqual({ zoom: 1, cx: 0.5, cy: 0.5 });
    expect(clampView({ zoom: 99, cx: 0.5, cy: 0.5 }, D).zoom).toBe(INSPECT_MAX_ZOOM);
  });

  it("dragging moves the picture with the pointer; fit has nothing to pan", () => {
    const v = panBy({ zoom: 1, cx: 0.5, cy: 0.5 }, D, 400, 0);
    expect(v.cx).toBeCloseTo(0.5 - 400 / 4000);
    expect(panBy(FIT, D, 50, 50)).toEqual(FIT);
  });

  it("the navigator rectangle is the viewport as fractions, and a click centres the view", () => {
    expect(navigatorRect({ zoom: 1, cx: 0.5, cy: 0.5 }, D)).toEqual({ x: 0.375, y: 0.375, w: 0.25, h: 0.25 });
    const r = navigatorRect({ zoom: 1, cx: 0, cy: 0 }, D);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    const c = navigatorCentre({ zoom: 1, cx: 0.5, cy: 0.5 }, D, 0.9, 0.1);
    expect(c.cx).toBeCloseTo(0.875); // clamped to keep the box inside the picture
    expect(c.cy).toBeCloseTo(0.125);
    expect(navigatorCentre({ zoom: 1, cx: 0.5, cy: 0.5 }, D, 0.6, 0.5)).toEqual({ zoom: 1, cx: 0.6, cy: 0.5 });
  });

  it("picture size prefers the original, then a matching document size, then the thumbnail", () => {
    const thumb = { naturalWidth: 1024, naturalHeight: 683 };
    expect(pictureSize({ w: 6000, h: 4000 }, thumb, { naturalWidth: 6016, naturalHeight: 4016 })).toEqual({ w: 6016, h: 4016 });
    expect(pictureSize({ w: 6000, h: 4000 }, thumb, null)).toEqual({ w: 6000, h: 4000 });
    expect(pictureSize({ w: 4000, h: 6000 }, thumb, null)).toEqual({ w: 1024, h: 683 });
    expect(pictureSize({ w: 6000, h: 4000 }, null, null)).toEqual({ w: 0, h: 0 });
  });
});

function open(item = 3, list = [1, 3, 5]) {
  const doc = flatDoc(8);
  act(() => usePicks.getState().openDoc("p1", doc));
  act(() => usePicks.setState({ inspect: item, inspectList: list, inspectView: { ...FIT } }));
  return doc;
}

describe("Inspector", () => {
  const spies = {
    inspectStep: vi.fn(),
    closeInspect: vi.fn(),
    togglePick: vi.fn(),
    toggleReject: vi.fn(),
    toggleLabelOn: vi.fn(),
    openLabelMenu: vi.fn(),
    starsAt: vi.fn(),
    setInspectView: vi.fn(),
  };
  beforeEach(() => {
    Object.values(spies).forEach((s) => s.mockReset());
    usePicks.getState().closeSession();
  });
  afterEach(() => usePicks.getState().closeSession());
  const wire = () => usePicks.setState(spies);

  it("renders nothing while closed", () => {
    render(<Inspector />);
    expect(screen.queryByTestId("inspector")).toBeNull();
  });

  it("shows the name, n of N and the place in your order", () => {
    const doc = open();
    render(<Inspector />);
    expect(screen.getByRole("dialog", { name: "Look closer" })).toBeTruthy();
    expect(screen.getByText(doc.items[3]?.camera ?? "")).toBeTruthy();
    expect(screen.getByTestId("inspector-count").textContent).toBe("2 of 3");
    expect(screen.getByText("#4 in your order")).toBeTruthy();
    expect(screen.getByTestId("inspector-zoom").textContent).toBe("Fit");
  });

  it("the controls call the store's actions on the inspected picture", () => {
    open();
    wire();
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "Pick" }));
    expect(spies.togglePick).toHaveBeenCalledWith([3]);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(spies.toggleReject).toHaveBeenCalledWith([3]);
    fireEvent.click(screen.getByRole("button", { name: "Favorite" }));
    expect(spies.toggleLabelOn).toHaveBeenCalledWith([3], "fav");
    fireEvent.click(screen.getByRole("button", { name: "Labels…" }));
    expect(spies.openLabelMenu).toHaveBeenCalledWith([3]);
    fireEvent.click(screen.getByRole("button", { name: "4 stars" }));
    expect(spies.starsAt).toHaveBeenCalledWith(3, 4);
    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(spies.setInspectView).toHaveBeenCalledWith({ zoom: 0, cx: 0.5, cy: 0.5 });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(spies.closeInspect).toHaveBeenCalled();
  });

  it("clicking the current star count clears the stars; pick shows as pressed", () => {
    const doc = open();
    act(() => usePicks.setState({ doc: { ...doc, items: doc.items.map((it, i) => (i === 3 ? { ...it, stars: 2, state: PICKED } : it)) } }));
    wire();
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "2 stars" }));
    expect(spies.starsAt).toHaveBeenCalledWith(3, 0);
    expect(screen.getByRole("button", { name: "Pick" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("the side arrows step", () => {
    open();
    wire();
    render(<Inspector />);
    fireEvent.click(screen.getByRole("button", { name: "Next picture" }));
    expect(spies.inspectStep).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Previous picture" }));
    expect(spies.inspectStep).toHaveBeenLastCalledWith(-1);
  });

  it("has no arrows for a list of one", () => {
    open(3, [3]);
    render(<Inspector />);
    expect(screen.queryByRole("button", { name: "Next picture" })).toBeNull();
  });

  it("Space is handled by the inspector and never reaches the window's key map", () => {
    open();
    wire();
    const window_ = vi.fn();
    window.addEventListener("keydown", window_);
    render(<Inspector />);
    const e = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    window.removeEventListener("keydown", window_);
    expect(e.defaultPrevented).toBe(true);
    expect(window_).not.toHaveBeenCalled();
  });

  it("other keys pass through to the window", () => {
    open();
    render(<Inspector />);
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    window.removeEventListener("keydown", seen);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
