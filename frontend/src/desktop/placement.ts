/**
 * Window geometry (Phase 28, SPEC §4.3, §4.4): where a new window goes, snap
 * zone rects, clamping, refit, magnet and resize maths. Pure functions; the
 * frame (`window/`) and the store call them.
 *
 * Coordinates are CSS px in desktop-area coordinates (origin = the area's
 * top-left). On macOS the area's top 32 px is the OS drag strip (§5.6):
 * `top` parameters carry it, 0 elsewhere.
 */
import { appSize } from "./apps";
import type { AppId, Frame, SnapZone, WindowMode, WindowState } from "./types";

export const TITLEBAR_H = 36;
export const TASKBAR_H = 44;
/** A window keeps at least this much of its title bar inside the desktop area. */
export const KEEP_VISIBLE = 120;
/** New windows open maximised when the desktop area is smaller than this. */
export const SMALL_AREA = { w: 1280, h: 760 } as const;
/** The macOS drag strip at the top of the desktop area (§5.6). */
export const MAC_STRIP = 32;
/** Magnet and edge-snap distance (§4.4). */
export const MAGNET_PX = 8;
/** The share of an edge that counts as its corner for quarter snapping (§4.4). */
export const CORNER_SHARE = 0.22;
/** Saved frames are rescaled when the area changed by more than this share (§13). */
export const RESCALE_OVER = 0.2;
const CASCADE = 28;
const CASCADE_CYCLE = 6;

export interface Area {
  w: number;
  h: number;
}

/** What a frame may not go beyond. */
export interface FrameLimits {
  minW?: number;
  minH?: number;
  /** The smallest y (the macOS strip). */
  top?: number;
}

/** The smallest frame (title bar included) an app's window may have. */
export function frameLimits(app: AppId, top = 0): Required<FrameLimits> {
  const s = appSize(app);
  return { minW: s.minW, minH: s.minH + TITLEBAR_H, top };
}

/** Whether the area is too small for the app's minimum (the window then maximises, §14). */
export function areaTooSmall(app: AppId, area: Area, top = 0): boolean {
  const l = frameLimits(app, top);
  return area.w < l.minW || area.h < l.minH + top;
}

/**
 * Keeps a frame inside the area: never above `top`, ≥ KEEP_VISIBLE px of
 * title bar visible, never smaller than the minimum and never bigger than the
 * area (the area wins when it is smaller than the minimum).
 */
export function clampFrame(f: Frame, area: Area, lim: FrameLimits = {}): Frame {
  const top = lim.top ?? 0;
  const maxW = Math.max(area.w, 1);
  const maxH = Math.max(area.h - top, 1);
  const w = Math.min(Math.max(f.w, lim.minW ?? 0), maxW);
  const h = Math.min(Math.max(f.h, lim.minH ?? 0), maxH);
  const x = Math.min(Math.max(f.x, KEEP_VISIBLE - w), Math.max(area.w - KEEP_VISIBLE, 0));
  const y = Math.min(Math.max(f.y, top), Math.max(area.h - TITLEBAR_H, top));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** The normal frame and mode for a newly opened window. `openCount` = windows already open (for the cascade). */
export function placeNew(app: AppId, area: Area, openCount: number, last?: Frame, top = 0): { frame: Frame; mode: WindowMode } {
  const small = area.w < SMALL_AREA.w || area.h < SMALL_AREA.h;
  const lim = frameLimits(app, top);
  if (last) return { frame: clampFrame(last, area, lim), mode: small ? "maximized" : "normal" };
  const s = appSize(app);
  const w = Math.min(s.w, area.w - 32);
  const h = Math.min(s.h + TITLEBAR_H, area.h - 32 - top);
  const step = (openCount % CASCADE_CYCLE) * CASCADE;
  const x = Math.round((area.w - w) / 2 - CASCADE * 2 + step);
  const y = Math.round(Math.max(top, top + (area.h - top - h) / 2 - CASCADE * 2 + step));
  return { frame: clampFrame({ x, y, w, h }, area, lim), mode: small ? "maximized" : "normal" };
}

/** The rect of a snap zone in the area (below `top`). */
export function zoneRect(zone: SnapZone, area: Area, top = 0): Frame {
  const W = area.w;
  const H = area.h - top;
  const hw = Math.round(W / 2);
  const hh = Math.round(H / 2);
  const t = Math.round(W / 3);
  const y0 = top;
  switch (zone) {
    case "left":
      return { x: 0, y: y0, w: hw, h: H };
    case "right":
      return { x: hw, y: y0, w: W - hw, h: H };
    case "top-left":
      return { x: 0, y: y0, w: hw, h: hh };
    case "top-right":
      return { x: hw, y: y0, w: W - hw, h: hh };
    case "bottom-left":
      return { x: 0, y: y0 + hh, w: hw, h: H - hh };
    case "bottom-right":
      return { x: hw, y: y0 + hh, w: W - hw, h: H - hh };
    case "left-third":
      return { x: 0, y: y0, w: t, h: H };
    case "center-third":
      return { x: t, y: y0, w: W - 2 * t, h: H };
    case "right-third":
      return { x: W - t, y: y0, w: t, h: H };
    case "left-two-thirds":
      return { x: 0, y: y0, w: W - t, h: H };
    case "right-two-thirds":
      return { x: t, y: y0, w: W - t, h: H };
  }
}

/**
 * Where a window is drawn right now, in desktop-area coordinates. Full screen
 * covers the whole shell (`screen`), whose origin is the area's origin.
 */
export function effectiveRect(w: Pick<WindowState, "frame" | "mode" | "snap">, area: Area, screen: Area, top = 0): Frame {
  if (w.mode === "fullscreen") return { x: 0, y: 0, w: screen.w, h: screen.h };
  if (w.mode === "maximized") return { x: 0, y: 0, w: area.w, h: area.h };
  if (w.snap) return zoneRect(w.snap, area, top);
  return w.frame;
}

export const sameFrame = (a: Frame, b: Frame): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// --- Edge snapping (§4.4) -------------------------------------------------

/** What dragging a window to an edge does: a zone, or "maximize" at the top edge. */
export type SnapTarget = SnapZone | "maximize";

/**
 * The snap target for a pointer in area coordinates, or null. The pointer must
 * be within `edge` px of a side: left/right → that half, the top or bottom
 * 22 % of that side → the quarter; the top edge → maximise.
 */
export function snapTargetAt(px: number, py: number, area: Area, top = 0, edge = MAGNET_PX): SnapTarget | null {
  const H = area.h - top;
  const ry = py - top;
  const nearL = px <= edge;
  const nearR = px >= area.w - edge;
  if (nearL || nearR) {
    const side = nearL ? "left" : "right";
    if (ry <= H * CORNER_SHARE) return nearL ? "top-left" : "top-right";
    if (ry >= H * (1 - CORNER_SHARE)) return nearL ? "bottom-left" : "bottom-right";
    return side;
  }
  if (ry <= edge) return "maximize";
  return null;
}

/** A stable key for the pointer's region, so callers recompute only when it changes. */
export function snapRegionKey(px: number, py: number, area: Area, top = 0, edge = MAGNET_PX): string {
  return snapTargetAt(px, py, area, top, edge) ?? "-";
}

/** Mod+Alt+Left/Right: the zones a repeated press cycles through (halves, then the thirds, §10). */
export const SNAP_CYCLE: Record<"left" | "right", SnapZone[]> = {
  left: ["left", "left-two-thirds", "left-third"],
  right: ["right", "right-two-thirds", "right-third"],
};

/** The next snap for a side key: from outside the side's cycle it starts at the half; from the other side it returns to normal (null). */
export function nextSnap(current: SnapZone | null, side: "left" | "right"): SnapZone | null {
  const own = SNAP_CYCLE[side];
  const other = SNAP_CYCLE[side === "left" ? "right" : "left"];
  if (current && own.includes(current)) return own[(own.indexOf(current) + 1) % own.length] ?? own[0] ?? null;
  if (current && other.includes(current)) return null;
  return own[0] ?? null;
}

// --- Magnet (§4.4) --------------------------------------------------------

export type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const RESIZE_DIRS: readonly ResizeDir[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

function nearest(value: number, candidates: number[], th: number): number | null {
  let best: number | null = null;
  let bd = th + 1;
  for (const c of candidates) {
    const d = Math.abs(c - value);
    if (d <= th && d < bd) {
      best = c;
      bd = d;
    }
  }
  return best;
}

/** The x and y lines a window edge may snap to: the area's edges and every other visible window's edges. */
export function magnetLines(others: Frame[], area: Area, top = 0): { xs: number[]; ys: number[] } {
  const xs = [0, area.w];
  const ys = [top, area.h];
  for (const o of others) {
    xs.push(o.x, o.x + o.w);
    ys.push(o.y, o.y + o.h);
  }
  return { xs, ys };
}

/** A moved frame with its edges pulled to the nearest line within `th` (one axis at a time, left/top edge first). */
export function magnetMove(f: Frame, lines: { xs: number[]; ys: number[] }, th = MAGNET_PX): Frame {
  let x = f.x;
  let y = f.y;
  const sx = nearest(f.x, lines.xs, th);
  const ex = nearest(f.x + f.w, lines.xs, th);
  if (sx !== null && (ex === null || Math.abs(sx - f.x) <= Math.abs(ex - (f.x + f.w)))) x = sx;
  else if (ex !== null) x = ex - f.w;
  const sy = nearest(f.y, lines.ys, th);
  const ey = nearest(f.y + f.h, lines.ys, th);
  if (sy !== null && (ey === null || Math.abs(sy - f.y) <= Math.abs(ey - (f.y + f.h)))) y = sy;
  else if (ey !== null) y = ey - f.h;
  return { ...f, x, y };
}

/** A resized frame with the edges being dragged pulled to the nearest lines. */
export function magnetResize(f: Frame, dir: ResizeDir, lines: { xs: number[]; ys: number[] }, th = MAGNET_PX): Frame {
  let { x, y, w, h } = f;
  if (dir.includes("w")) {
    const s = nearest(x, lines.xs, th);
    if (s !== null) {
      w += x - s;
      x = s;
    }
  }
  if (dir.includes("e")) {
    const s = nearest(x + w, lines.xs, th);
    if (s !== null) w = s - x;
  }
  if (dir.includes("n")) {
    const s = nearest(y, lines.ys, th);
    if (s !== null) {
      h += y - s;
      y = s;
    }
  }
  if (dir.includes("s")) {
    const s = nearest(y + h, lines.ys, th);
    if (s !== null) h = s - y;
  }
  return { x, y, w, h };
}

// --- Drag and resize ------------------------------------------------------

/** The frame while dragging: the start frame moved by the pointer's travel, kept inside the area. */
export function dragFrame(start: Frame, dx: number, dy: number, area: Area, top = 0): Frame {
  const x = Math.min(Math.max(start.x + dx, KEEP_VISIBLE - start.w), Math.max(area.w - KEEP_VISIBLE, 0));
  const y = Math.min(Math.max(start.y + dy, top), Math.max(area.h - TITLEBAR_H, top));
  return { x, y, w: start.w, h: start.h };
}

/** The frame while resizing from a handle, never below `min` and never beyond the area's edges. */
export function resizeFrame(start: Frame, dir: ResizeDir, dx: number, dy: number, min: { w: number; h: number }, area: Area, top = 0): Frame {
  let { x, y, w, h } = start;
  const right = start.x + start.w;
  const bottom = start.y + start.h;
  if (dir.includes("e")) w = Math.min(Math.max(start.w + dx, min.w), Math.max(area.w - start.x, min.w));
  if (dir.includes("s")) h = Math.min(Math.max(start.h + dy, min.h), Math.max(area.h - start.y, min.h));
  if (dir.includes("w")) {
    const nx = Math.min(Math.max(start.x + dx, Math.min(0, start.x)), right - min.w);
    x = nx;
    w = right - nx;
  }
  if (dir.includes("n")) {
    const ny = Math.min(Math.max(start.y + dy, top), bottom - min.h);
    y = ny;
    h = bottom - ny;
  }
  return { x, y, w, h };
}

/**
 * The normal frame of a window dragged out of maximised or snapped: its normal
 * size, with the grab point kept proportional under the pointer (§4.4).
 * `rect` = where it is drawn now; the pointer is in area coordinates.
 */
export function restoreUnderPointer(normal: Frame, rect: Frame, px: number, py: number, area: Area, top = 0): Frame {
  const ratio = rect.w > 0 ? Math.min(Math.max((px - rect.x) / rect.w, 0), 1) : 0.5;
  const grabY = Math.min(Math.max(py - rect.y, 0), TITLEBAR_H / 2);
  return clampFrame({ x: Math.round(px - ratio * normal.w), y: Math.round(py - grabY), w: normal.w, h: normal.h }, area, { top });
}

// --- Refit and rescale (§4.3, §13) ---------------------------------------

/** Whether an area changed by more than `share` in either dimension. */
export function areaChanged(from: Area, to: Area, share = RESCALE_OVER): boolean {
  if (from.w <= 0 || from.h <= 0) return false;
  return Math.abs(to.w - from.w) / from.w > share || Math.abs(to.h - from.h) / from.h > share;
}

/** A frame scaled from one desktop area to another (saved frames when the area changed a lot). */
export function rescaleFrame(f: Frame, from: Area, to: Area): Frame {
  if (from.w <= 0 || from.h <= 0) return f;
  const sx = to.w / from.w;
  const sy = to.h / from.h;
  return { x: Math.round(f.x * sx), y: Math.round(f.y * sy), w: Math.round(f.w * sx), h: Math.round(f.h * sy) };
}
