/**
 * `--win-inset` (Phase 28 §11.3): the window's content box's distances from
 * the viewport edges as `top right bottom left`, so a tool's full-cover
 * overlay (`inset: var(--win-inset, 0)`) covers its window and not the desktop.
 */

/** Writes the inset onto the frame when it changed. Returns the value. */
export function writeInset(frame: HTMLElement | null, content: HTMLElement | null): string | null {
  if (!frame || !content) return null;
  const r = content.getBoundingClientRect();
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const vh = document.documentElement.clientHeight || window.innerHeight;
  const v = `${Math.round(r.top)}px ${Math.round(vw - r.right)}px ${Math.round(vh - r.bottom)}px ${Math.round(r.left)}px`;
  if (frame.dataset.winInset !== v) {
    frame.dataset.winInset = v;
    frame.style.setProperty("--win-inset", v);
  }
  return v;
}
