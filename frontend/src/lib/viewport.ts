/**
 * The box a popover or overlay should stay inside (Phase 28 §11.3): the
 * desktop window's content rect when `el` is inside one, else the viewport.
 * Coordinates are viewport (client) coordinates, like getBoundingClientRect.
 */
export interface ViewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** The attribute every desktop window's content root carries. */
export const WINDOW_CONTENT_ATTR = "data-window-content";

export function viewportRect(el: Element | null | undefined): ViewRect {
  const root = el?.closest?.(`[${WINDOW_CONTENT_ATTR}]`);
  if (root) {
    const r = root.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }
  const w = typeof window === "undefined" ? 0 : window.innerWidth;
  const h = typeof window === "undefined" ? 0 : window.innerHeight;
  return { left: 0, top: 0, right: w, bottom: h, width: w, height: h };
}
