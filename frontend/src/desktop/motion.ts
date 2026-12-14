/**
 * Window animations (Phase 28 §4.6), Web Animations API only. Open from the
 * launcher's rect, minimise to the taskbar button, close with a fade, and a
 * glide when the window manager (not the pointer) moves the frame. Reduced
 * motion (the OS setting or Settings → Appearance) makes every one instant.
 *
 * Open, minimise and close use a transform on the frame for their short
 * duration (the content does not re-lay out); the glide animates
 * left/top/width/height, so a frame never rests under a transform and
 * `position: fixed` descendants keep their containing block (§4.4).
 */
import { usePrefs } from "./prefs";
import type { Frame, OpenFrom, WindowId } from "./types";

export const OPEN_MS = 180;
export const MINIMIZE_MS = 160;
export const CLOSE_MS = 120;
export const GLIDE_MS = 180;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** True when animations must be skipped. */
export function reducedMotion(): boolean {
  if (usePrefs.getState().reduceMotion) return true;
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// --- Where an opening window came from -----------------------------------

const esc = (s: string): string => (typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

const openFroms = new Map<WindowId, OpenFrom>();

/** The store notes the launcher's rect when it opens a window. */
export function noteOpenFrom(id: WindowId, from: OpenFrom | undefined): void {
  if (from) openFroms.set(id, from);
  else openFroms.delete(id);
}

/** The frame takes it once, when it mounts. */
export function takeOpenFrom(id: WindowId): OpenFrom | undefined {
  const f = openFroms.get(id);
  openFroms.delete(id);
  return f;
}

const restored = new Set<WindowId>();

/** A restored session's windows appear without the open animation. */
export function noteRestored(ids: WindowId[]): void {
  for (const id of ids) restored.add(id);
}

/** Whether a window that just mounted should play its open animation (once). */
export function shouldAnimateOpen(id: WindowId): boolean {
  return !restored.delete(id);
}

// --- Animations -----------------------------------------------------------

function canAnimate(el: Element | null | undefined): el is HTMLElement {
  return !!el && typeof (el as HTMLElement).animate === "function" && !reducedMotion();
}

const centre = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** A transform that puts the element's box at `from` (centre to centre, uniform scale). */
function transformFrom(el: HTMLElement, from: { x: number; y: number; w: number; h: number }): string {
  const r = el.getBoundingClientRect();
  const a = centre({ x: r.left, y: r.top, w: r.width, h: r.height });
  const b = centre(from);
  const s = r.width > 0 ? Math.min(Math.max(from.w / r.width, 0.08), 1) : 0.5;
  return `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(${s})`;
}

/** Open: from the launcher's rect (viewport coordinates), else scaling up from 0.96. */
export function animateOpen(el: HTMLElement | null, from?: OpenFrom): Animation | null {
  if (!canAnimate(el)) return null;
  const start = from ? transformFrom(el, from) : "scale(0.96)";
  return el.animate([{ transform: start, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: OPEN_MS, easing: EASE });
}

/** The taskbar button's rect for a window (viewport coordinates), or a point at the bottom centre. */
export function taskbarRect(id: WindowId): { x: number; y: number; w: number; h: number } {
  const btn = typeof document !== "undefined" ? document.querySelector<HTMLElement>(`[data-taskbar-app="${esc(id)}"]`) : null;
  if (btn) {
    const r = btn.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  return { x: window.innerWidth / 2 - 24, y: window.innerHeight - 40, w: 48, h: 40 };
}

/** Minimise: toward the taskbar button. Resolves when done (immediately when reduced). */
export async function animateMinimize(el: HTMLElement | null, id: WindowId): Promise<void> {
  if (!canAnimate(el)) return;
  const a = el.animate([{ transform: "none", opacity: 1 }, { transform: transformFrom(el, taskbarRect(id)), opacity: 0 }], { duration: MINIMIZE_MS, easing: EASE, fill: "forwards" });
  try {
    await a.finished;
  } catch {
    /* cancelled */
  }
}

/** Restore: the minimise animation in reverse. */
export function animateRestore(el: HTMLElement | null, id: WindowId): Animation | null {
  if (!canAnimate(el)) return null;
  return el.animate([{ transform: transformFrom(el, taskbarRect(id)), opacity: 0 }, { transform: "none", opacity: 1 }], { duration: MINIMIZE_MS, easing: EASE });
}

/** Close: a fade and 0.97 scale before the tree unmounts. Resolves when done. */
export async function playClose(id: WindowId): Promise<void> {
  if (typeof document === "undefined") return;
  const el = document.querySelector<HTMLElement>(`[data-window="${esc(id)}"]`);
  if (!canAnimate(el)) return;
  const a = el.animate([{ transform: "none", opacity: 1 }, { transform: "scale(0.97)", opacity: 0 }], { duration: CLOSE_MS, easing: EASE, fill: "forwards" });
  try {
    await a.finished;
  } catch {
    /* cancelled */
  }
}

/** Glide: the window manager moved the frame (maximise, snap, refit). */
export function glide(el: HTMLElement | null, from: Frame, to: Frame): Animation | null {
  if (!canAnimate(el)) return null;
  const px = (f: Frame) => ({ left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
  return el.animate([px(from), px(to)], { duration: GLIDE_MS, easing: EASE });
}
