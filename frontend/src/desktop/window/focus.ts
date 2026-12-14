/**
 * DOM focus for desktop windows (Phase 28 §4.5, §16): each window remembers
 * the element that last had focus; focusing the window (from the taskbar, the
 * switcher, a shortcut) puts focus back there, else on its content root.
 * Focus is never lost on close: it goes to the next window, else the taskbar.
 */
import type { WindowId } from "../types";

const last = new Map<WindowId, HTMLElement>();

const esc = (s: string): string => (typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

export function frameOf(id: WindowId): HTMLElement | null {
  return typeof document === "undefined" ? null : document.querySelector<HTMLElement>(`[data-window="${esc(id)}"]`);
}

/** Called from the frame's focusout: remembers where focus was inside the window. */
export function rememberFocus(id: WindowId, el: HTMLElement | null): void {
  if (el && el !== document.body) last.set(id, el);
}

export function forgetFocus(id: WindowId): void {
  last.delete(id);
}

/** Whether DOM focus is already inside the window. */
export function hasDomFocus(id: WindowId): boolean {
  const f = frameOf(id);
  return !!f && f.contains(document.activeElement) && document.activeElement !== document.body;
}

/** Restores DOM focus into a window: the element that had it, else the content root. */
export function focusWindowDom(id: WindowId): void {
  const frame = frameOf(id);
  if (!frame) return;
  const prev = last.get(id);
  if (prev && prev.isConnected && frame.contains(prev)) {
    prev.focus({ preventScroll: true });
    return;
  }
  const root = frame.querySelector<HTMLElement>("[data-window-content]");
  if (root) {
    if (!root.hasAttribute("tabindex")) root.tabIndex = -1;
    root.focus({ preventScroll: true });
  }
}

export type FocusRegion = "taskbar" | "desktop" | "window";

const FOCUSABLE = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Moves keyboard focus into a region. `window` needs the focused window's id. False when the region isn't there. */
export function focusRegion(region: FocusRegion, windowId?: WindowId | null): boolean {
  if (typeof document === "undefined") return false;
  if (region === "window") {
    if (!windowId || !frameOf(windowId)) return false;
    focusWindowDom(windowId);
    return true;
  }
  const el = document.querySelector<HTMLElement>(`[data-region="${region}"]`);
  if (!el) return false;
  const target = el.querySelector<HTMLElement>(FOCUSABLE) ?? el;
  if (target === el && !el.hasAttribute("tabindex")) el.tabIndex = -1;
  target.focus({ preventScroll: true });
  return true;
}

/** Which region currently holds DOM focus. */
export function currentRegion(windowId?: WindowId | null): FocusRegion | null {
  const a = typeof document === "undefined" ? null : document.activeElement;
  if (!a) return null;
  if (a.closest('[data-region="taskbar"]')) return "taskbar";
  if (windowId && a.closest(`[data-window="${esc(windowId)}"]`)) return "window";
  if (a.closest('[data-region="desktop"]')) return "desktop";
  return null;
}
