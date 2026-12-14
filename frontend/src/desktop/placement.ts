/**
 * Window geometry (Phase 28, SPEC §4.3, §4.4): where a new window goes, snap
 * zone rects, clamping. Pure functions. W0 basics; W1 owns and extends this
 * (magnet, refit, rescale on a changed area).
 */
import { appSize } from "./apps";
import type { AppId, Frame, SnapZone, WindowMode, WindowState } from "./types";

export const TITLEBAR_H = 36;
export const TASKBAR_H = 44;
/** A window keeps at least this much of its title bar inside the desktop area. */
export const KEEP_VISIBLE = 120;
/** New windows open maximised when the desktop area is smaller than this. */
export const SMALL_AREA = { w: 1280, h: 760 } as const;
const CASCADE = 28;
const CASCADE_CYCLE = 6;

export interface Area {
  w: number;
  h: number;
}

/** Keeps a frame inside the area: never above the top, ≥ KEEP_VISIBLE px of title bar visible, no bigger than the area. */
export function clampFrame(f: Frame, area: Area): Frame {
  const w = Math.min(f.w, Math.max(area.w, 1));
  const h = Math.min(f.h, Math.max(area.h, 1));
  const x = Math.min(Math.max(f.x, KEEP_VISIBLE - w), Math.max(area.w - KEEP_VISIBLE, 0));
  const y = Math.min(Math.max(f.y, 0), Math.max(area.h - TITLEBAR_H, 0));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** The normal frame and mode for a newly opened window. `openCount` = windows already open (for the cascade). */
export function placeNew(app: AppId, area: Area, openCount: number, last?: Frame): { frame: Frame; mode: WindowMode } {
  const small = area.w < SMALL_AREA.w || area.h < SMALL_AREA.h;
  if (last) return { frame: clampFrame(last, area), mode: small ? "maximized" : "normal" };
  const s = appSize(app);
  const w = Math.min(s.w, area.w - 32);
  const h = Math.min(s.h + TITLEBAR_H, area.h - 32);
  const step = (openCount % CASCADE_CYCLE) * CASCADE;
  const x = Math.round((area.w - w) / 2 - CASCADE * 2 + step);
  const y = Math.round(Math.max(0, (area.h - h) / 2 - CASCADE * 2 + step));
  return { frame: clampFrame({ x, y, w, h }, area), mode: small ? "maximized" : "normal" };
}

/** The rect of a snap zone in the area. */
export function zoneRect(zone: SnapZone, area: Area): Frame {
  const W = area.w;
  const H = area.h;
  const hw = Math.round(W / 2);
  const hh = Math.round(H / 2);
  const t = Math.round(W / 3);
  switch (zone) {
    case "left":
      return { x: 0, y: 0, w: hw, h: H };
    case "right":
      return { x: hw, y: 0, w: W - hw, h: H };
    case "top-left":
      return { x: 0, y: 0, w: hw, h: hh };
    case "top-right":
      return { x: hw, y: 0, w: W - hw, h: hh };
    case "bottom-left":
      return { x: 0, y: hh, w: hw, h: H - hh };
    case "bottom-right":
      return { x: hw, y: hh, w: W - hw, h: H - hh };
    case "left-third":
      return { x: 0, y: 0, w: t, h: H };
    case "center-third":
      return { x: t, y: 0, w: W - 2 * t, h: H };
    case "right-third":
      return { x: W - t, y: 0, w: t, h: H };
    case "left-two-thirds":
      return { x: 0, y: 0, w: W - t, h: H };
    case "right-two-thirds":
      return { x: t, y: 0, w: W - t, h: H };
  }
}

/**
 * Where a window is drawn right now, in desktop-area coordinates. Full screen
 * covers the whole shell (`screen`), whose origin is the area's origin.
 */
export function effectiveRect(w: Pick<WindowState, "frame" | "mode" | "snap">, area: Area, screen: Area): Frame {
  if (w.mode === "fullscreen") return { x: 0, y: 0, w: screen.w, h: screen.h };
  if (w.mode === "maximized") return { x: 0, y: 0, w: area.w, h: area.h };
  if (w.snap) return zoneRect(w.snap, area);
  return w.frame;
}
