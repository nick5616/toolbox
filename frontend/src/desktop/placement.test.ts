import { describe, expect, it } from "vitest";
import {
  areaChanged,
  areaTooSmall,
  clampFrame,
  dragFrame,
  effectiveRect,
  frameLimits,
  KEEP_VISIBLE,
  MAC_STRIP,
  magnetLines,
  magnetMove,
  magnetResize,
  nextSnap,
  placeNew,
  rescaleFrame,
  resizeFrame,
  restoreUnderPointer,
  snapRegionKey,
  snapTargetAt,
  TITLEBAR_H,
  zoneRect,
} from "./placement";
import { SNAP_ZONES } from "./types";

const area = { w: 1600, h: 900 };

describe("placeNew", () => {
  it("centres the first window and cascades 28 px per open window, cycling every 6", () => {
    const a = placeNew("downloader", area, 0).frame;
    const b = placeNew("downloader", area, 1).frame;
    const c = placeNew("downloader", area, 6).frame;
    expect(b.x - a.x).toBe(28);
    expect(b.y).toBeGreaterThan(a.y);
    expect(c).toEqual(a);
  });

  it("includes the title bar in the height and stays inside the area", () => {
    const f = placeNew("downloader", area, 0).frame;
    expect(f.h).toBe(760 + TITLEBAR_H);
    expect(f.x).toBeGreaterThanOrEqual(0);
    expect(f.x + f.w).toBeLessThanOrEqual(area.w);
  });

  it("opens maximised on a small desktop and uses the saved frame when there is one", () => {
    expect(placeNew("downloader", { w: 1180, h: 720 }, 0).mode).toBe("maximized");
    expect(placeNew("downloader", area, 0).mode).toBe("normal");
    const last = { x: 40, y: 50, w: 1000, h: 700 };
    expect(placeNew("downloader", area, 3, last).frame).toEqual(last);
  });

  it("never places a window above the macOS strip", () => {
    expect(placeNew("downloader", area, 0, undefined, MAC_STRIP).frame.y).toBeGreaterThanOrEqual(MAC_STRIP);
    expect(placeNew("downloader", area, 0, { x: 10, y: 0, w: 1000, h: 700 }, MAC_STRIP).frame.y).toBe(MAC_STRIP);
  });
});

describe("clampFrame", () => {
  it("keeps 120 px of the title bar inside and never goes above the top", () => {
    const f = clampFrame({ x: -2000, y: -50, w: 900, h: 600 }, area);
    expect(f.x).toBe(KEEP_VISIBLE - 900);
    expect(f.y).toBe(0);
    const g = clampFrame({ x: 5000, y: 5000, w: 900, h: 600 }, area);
    expect(g.x).toBe(area.w - KEEP_VISIBLE);
    expect(g.y).toBe(area.h - TITLEBAR_H);
  });

  it("enforces the minimum, but the area wins when it is smaller than the minimum", () => {
    const lim = frameLimits("downloader");
    expect(clampFrame({ x: 0, y: 0, w: 100, h: 100 }, area, lim)).toMatchObject({ w: 900, h: 540 + TITLEBAR_H });
    expect(clampFrame({ x: 0, y: 0, w: 100, h: 100 }, { w: 700, h: 400 }, lim)).toMatchObject({ w: 700, h: 400 });
    expect(areaTooSmall("downloader", { w: 700, h: 400 })).toBe(true);
    expect(areaTooSmall("downloader", area)).toBe(false);
  });

  it("small apps have smaller minimums", () => {
    expect(frameLimits("clipboard")).toMatchObject({ minW: 480, minH: 360 + TITLEBAR_H });
  });
});

describe("zones and rects", () => {
  it("every zone fits inside the area and halves/thirds tile it", () => {
    for (const z of SNAP_ZONES) {
      const r = zoneRect(z, area);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(area.w);
      expect(r.y + r.h).toBeLessThanOrEqual(area.h);
    }
    expect(zoneRect("left", area).w + zoneRect("right", area).w).toBe(area.w);
    expect(zoneRect("left-third", area).w + zoneRect("center-third", area).w + zoneRect("right-third", area).w).toBe(area.w);
    expect(zoneRect("left-two-thirds", area).w + zoneRect("right-third", area).w).toBe(area.w);
  });

  it("zones start below the macOS strip", () => {
    expect(zoneRect("top-left", area, MAC_STRIP).y).toBe(MAC_STRIP);
    const bl = zoneRect("bottom-left", area, MAC_STRIP);
    expect(bl.y + bl.h).toBe(area.h);
  });

  it("effectiveRect: full screen covers the shell, maximised the area, a snap its zone, else the frame", () => {
    const frame = { x: 10, y: 20, w: 300, h: 200 };
    const screen = { w: 1600, h: 944 };
    expect(effectiveRect({ frame, mode: "fullscreen", snap: null }, area, screen)).toEqual({ x: 0, y: 0, w: 1600, h: 944 });
    expect(effectiveRect({ frame, mode: "maximized", snap: null }, area, screen)).toEqual({ x: 0, y: 0, w: 1600, h: 900 });
    expect(effectiveRect({ frame, mode: "normal", snap: "right" }, area, screen)).toEqual(zoneRect("right", area));
    expect(effectiveRect({ frame, mode: "normal", snap: null }, area, screen)).toEqual(frame);
  });
});

describe("edge snapping", () => {
  it("snaps within 8 px of an edge: halves, quarters at the top and bottom 22 %, maximise at the top", () => {
    expect(snapTargetAt(4, 450, area)).toBe("left");
    expect(snapTargetAt(1596, 450, area)).toBe("right");
    expect(snapTargetAt(4, 100, area)).toBe("top-left");
    expect(snapTargetAt(1596, 100, area)).toBe("top-right");
    expect(snapTargetAt(4, 800, area)).toBe("bottom-left");
    expect(snapTargetAt(1596, 800, area)).toBe("bottom-right");
    expect(snapTargetAt(800, 3, area)).toBe("maximize");
  });

  it("does nothing away from the edges", () => {
    expect(snapTargetAt(9, 450, area)).toBeNull();
    expect(snapTargetAt(800, 9, area)).toBeNull();
    expect(snapTargetAt(800, 450, area)).toBeNull();
  });

  it("measures the 22 % below the macOS strip", () => {
    expect(snapTargetAt(2, MAC_STRIP + 10, area, MAC_STRIP)).toBe("top-left");
    expect(snapTargetAt(800, MAC_STRIP + 4, area, MAC_STRIP)).toBe("maximize");
  });

  it("the region key changes only when the target does", () => {
    expect(snapRegionKey(4, 450, area)).toBe(snapRegionKey(5, 460, area));
    expect(snapRegionKey(4, 450, area)).not.toBe(snapRegionKey(4, 50, area));
    expect(snapRegionKey(800, 450, area)).toBe("-");
  });
});

describe("Mod+Alt+Left/Right cycling", () => {
  it("goes half, two thirds, third, half; the other side returns to normal", () => {
    expect(nextSnap(null, "left")).toBe("left");
    expect(nextSnap("left", "left")).toBe("left-two-thirds");
    expect(nextSnap("left-two-thirds", "left")).toBe("left-third");
    expect(nextSnap("left-third", "left")).toBe("left");
    expect(nextSnap("left", "right")).toBeNull();
    expect(nextSnap("top-left", "right")).toBe("right");
  });
});

describe("magnet", () => {
  const others = [{ x: 400, y: 100, w: 300, h: 300 }];
  const lines = magnetLines(others, area);

  it("pulls an edge within 8 px to another window's edge or the area's edge", () => {
    expect(magnetMove({ x: 105, y: 200, w: 300, h: 200 }, lines)).toMatchObject({ x: 100 }); // right edge 405 → 400
    expect(magnetMove({ x: 703, y: 200, w: 300, h: 200 }, lines)).toMatchObject({ x: 700 }); // left edge → other's right edge
    expect(magnetMove({ x: 5, y: 200, w: 300, h: 200 }, lines)).toMatchObject({ x: 0 });
    expect(magnetMove({ x: 1295, y: 200, w: 300, h: 200 }, lines)).toMatchObject({ x: 1300 }); // right edge → area edge
  });

  it("leaves a window alone when nothing is within 8 px", () => {
    const f = { x: 150, y: 450, w: 200, h: 100 };
    expect(magnetMove(f, lines)).toEqual(f);
  });

  it("snaps only the edges being resized", () => {
    const f = { x: 100, y: 200, w: 297, h: 200 };
    expect(magnetResize(f, "e", lines)).toEqual({ x: 100, y: 200, w: 300, h: 200 }); // right edge 397 → 400
    expect(magnetResize(f, "w", lines)).toEqual(f);
  });
});

describe("drag and resize maths", () => {
  const f = { x: 100, y: 100, w: 800, h: 600 };

  it("drags 1:1 and keeps the title bar reachable", () => {
    expect(dragFrame(f, 50, 25, area)).toEqual({ x: 150, y: 125, w: 800, h: 600 });
    expect(dragFrame(f, 0, -500, area).y).toBe(0);
    expect(dragFrame(f, 0, -500, area, MAC_STRIP).y).toBe(MAC_STRIP);
    expect(dragFrame(f, 5000, 0, area).x).toBe(area.w - KEEP_VISIBLE);
  });

  it("resizes from each handle and never below the minimum", () => {
    const min = { w: 500, h: 400 };
    expect(resizeFrame(f, "e", 100, 0, min, area)).toMatchObject({ x: 100, w: 900 });
    expect(resizeFrame(f, "s", 0, 100, min, area)).toMatchObject({ y: 100, h: 700 });
    expect(resizeFrame(f, "w", 100, 0, min, area)).toMatchObject({ x: 200, w: 700 });
    expect(resizeFrame(f, "n", 0, 50, min, area)).toMatchObject({ y: 150, h: 550 });
    expect(resizeFrame(f, "e", -900, 0, min, area).w).toBe(500);
    const nw = resizeFrame(f, "nw", 1000, 1000, min, area);
    expect(nw.w).toBe(500);
    expect(nw.h).toBe(400);
    expect(nw.x + nw.w).toBe(900); // the opposite edge stays put
    expect(nw.y + nw.h).toBe(700);
  });

  it("does not resize above the macOS strip", () => {
    expect(resizeFrame(f, "n", 0, -500, { w: 500, h: 400 }, area, MAC_STRIP).y).toBe(MAC_STRIP);
  });

  it("restores a maximised window under the pointer keeping the grab point proportional", () => {
    const normal = { x: 100, y: 100, w: 800, h: 600 };
    const rect = { x: 0, y: 0, w: 1600, h: 900 };
    // grabbed at 75 % of the width: stays at 75 % of the normal width
    const r = restoreUnderPointer(normal, rect, 1200, 10, area);
    expect(r.w).toBe(800);
    expect(r.x).toBe(1200 - 600);
    expect(r.y).toBe(0);
    // grabbed at the left edge: window starts at the pointer
    expect(restoreUnderPointer(normal, rect, 0, 10, area).x).toBe(0);
  });
});

describe("area changes", () => {
  it("detects a change of more than 20 % in either dimension", () => {
    expect(areaChanged({ w: 1600, h: 900 }, { w: 1500, h: 880 })).toBe(false);
    expect(areaChanged({ w: 1600, h: 900 }, { w: 1200, h: 900 })).toBe(true);
    expect(areaChanged({ w: 1600, h: 900 }, { w: 1600, h: 600 })).toBe(true);
    expect(areaChanged({ w: 0, h: 0 }, { w: 1600, h: 900 })).toBe(false);
  });

  it("rescales a frame to the new area", () => {
    expect(rescaleFrame({ x: 100, y: 50, w: 800, h: 450 }, { w: 1600, h: 900 }, { w: 800, h: 450 })).toEqual({ x: 50, y: 25, w: 400, h: 225 });
  });
});
