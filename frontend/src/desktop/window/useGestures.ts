/**
 * Drag and resize (Phase 28 §4.4). Our own code, no library:
 * - `pointerdown` on the title bar or a handle → pointer capture;
 * - moves are coalesced to one `requestAnimationFrame` and written straight to
 *   the frame's `style.left/top/width/height`, with no React render;
 * - `pointerup` → `commitFrame` (or a snap).
 *
 * Frames use left/top, never a transform, so `position: fixed` content keeps
 * its containing block. `body[data-wm-interacting]` shields window content
 * for the length of the gesture.
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  dragFrame,
  effectiveRect,
  frameLimits,
  magnetLines,
  magnetMove,
  magnetResize,
  resizeFrame,
  restoreUnderPointer,
  sameFrame,
  snapRegionKey,
  snapTargetAt,
  zoneRect,
  type ResizeDir,
} from "../placement";
import { macTop, useDesktop } from "../store";
import type { Frame, WindowId } from "../types";
import { useSnapPreview } from "./snapPreview";
import { writeInset } from "./winInset";

/** Pointer travel before a title-bar press becomes a drag (a double-click never moves a window). */
export const DRAG_THRESHOLD = 3;

export const RESIZE_CURSORS: Record<ResizeDir, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

const INTERACTIVE = "button, input, select, textarea, a, summary, [role='button'], [role='menuitem'], [role='tab'], [contenteditable='true'], [data-no-drag]";

/** True when a press landed on something that has its own behaviour (a control in the title bar). */
export function isInteractiveTarget(t: EventTarget | null): boolean {
  return t instanceof Element && !!t.closest(INTERACTIVE);
}

export interface Gestures {
  onTitlePointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onHandlePointerDown: (dir: ResizeDir) => (e: ReactPointerEvent<HTMLElement>) => void;
}

export function useWindowGestures(
  id: WindowId,
  frameRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  /** The rect the DOM shows right now; the gesture keeps it current so the frame's glide knows where it is. */
  liveRef: MutableRefObject<Frame | null>,
): Gestures {
  const cleanup = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      cleanup.current?.();
    },
    [],
  );

  const run = useCallback(
    (e: ReactPointerEvent<HTMLElement>, kind: "move" | ResizeDir) => {
      if (e.button !== 0) return;
      const el = frameRef.current;
      if (!el) return;
      const desk = useDesktop;
      const st = desk.getState();
      const w = st.windows[id];
      if (!w || w.mode === "fullscreen") return;
      const placed = w.mode === "normal" && !w.snap;
      if (kind !== "move" && !placed) return;
      if (cleanup.current) cleanup.current();

      const target = e.currentTarget;
      const parent = (el.offsetParent ?? el.parentElement) as HTMLElement | null;
      const origin = parent ? parent.getBoundingClientRect() : { left: 0, top: 0 };
      const top = macTop();
      const area = st.area;
      const lim = frameLimits(w.app, top);
      const startRect = effectiveRect(w, area, st.screen, top);
      const others: Frame[] = [];
      for (const k of st.order) {
        const o = st.windows[k];
        if (k !== id && o && !o.minimized) others.push(effectiveRect(o, area, st.screen, top));
      }
      const lines = magnetLines(others, area, top);

      let started = false;
      let startFrame: Frame = startRect;
      let base = { x: e.clientX, y: e.clientY };
      let ptr = { x: e.clientX, y: e.clientY };
      let alt = e.altKey;
      let frame: Frame = startRect;
      let snapKey = "-";
      let raf = 0;
      let hasOverlay = false;
      const z0 = el.style.zIndex;

      const apply = (f: Frame) => {
        const prev = liveRef.current;
        if (!prev || prev.x !== f.x) el.style.left = `${f.x}px`;
        if (!prev || prev.y !== f.y) el.style.top = `${f.y}px`;
        if (!prev || prev.w !== f.w) el.style.width = `${f.w}px`;
        if (!prev || prev.h !== f.h) el.style.height = `${f.h}px`;
        liveRef.current = f;
        frame = f;
      };

      const begin = () => {
        started = true;
        hasOverlay = !!el.querySelector("[aria-modal='true']");
        desk.getState().setInteracting(id);
        document.body.setAttribute("data-wm-interacting", id);
        if (kind !== "move") document.body.style.cursor = RESIZE_CURSORS[kind];
        // The dragged window sits one step above its z so the snap preview can sit between it and the rest.
        el.style.zIndex = String((Number.parseInt(z0, 10) || 0) + 1);
        if (kind === "move" && !placed) {
          // Dragging a maximised or snapped window restores it under the pointer (§4.4).
          const restored = restoreUnderPointer(w.frame, startRect, ptr.x - origin.left, ptr.y - origin.top, area, top);
          apply(restored);
          desk.getState().commitFrame(id, restored);
          startFrame = desk.getState().windows[id]?.frame ?? restored;
          base = { ...ptr };
          if (!sameFrame(startFrame, restored)) apply(startFrame);
        } else {
          startFrame = w.frame;
          if (kind !== "move") startFrame = startRect;
        }
      };

      const tick = () => {
        raf = 0;
        const dx = ptr.x - base.x;
        const dy = ptr.y - base.y;
        if (kind === "move") {
          let f = dragFrame(startFrame, dx, dy, area, top);
          if (!alt) f = magnetMove(f, lines);
          apply(f);
          const ax = ptr.x - origin.left;
          const ay = ptr.y - origin.top;
          const key = snapRegionKey(ax, ay, area, top);
          if (key !== snapKey) {
            snapKey = key;
            const t = snapTargetAt(ax, ay, area, top);
            useSnapPreview.getState().set(id, t ? (t === "maximize" ? { x: 0, y: 0, w: area.w, h: area.h } : zoneRect(t, area, top)) : null);
          }
          if (hasOverlay) writeInset(el, contentRef.current);
        } else {
          let f = resizeFrame(startFrame, kind, dx, dy, { w: lim.minW, h: lim.minH }, area, top);
          if (!alt) {
            const m = magnetResize(f, kind, lines);
            if (m.w >= lim.minW && m.h >= lim.minH) f = m;
          }
          apply(f);
          writeInset(el, contentRef.current);
        }
      };

      const move = (ev: PointerEvent) => {
        ptr = { x: ev.clientX, y: ev.clientY };
        alt = ev.altKey;
        if (!started) {
          if (Math.hypot(ptr.x - base.x, ptr.y - base.y) < DRAG_THRESHOLD) return;
          begin();
        }
        if (!raf) raf = requestAnimationFrame(tick);
      };

      const finish = (commit: boolean) => {
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", up);
        target.removeEventListener("pointercancel", cancel);
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        cleanup.current = null;
        try {
          target.releasePointerCapture(e.pointerId);
        } catch {
          /* already released */
        }
        if (!started) return;
        if (commit) tick();
        const t = commit && kind === "move" ? snapTargetAt(ptr.x - origin.left, ptr.y - origin.top, area, top) : null;
        useSnapPreview.getState().set(null, null);
        document.body.removeAttribute("data-wm-interacting");
        document.body.style.cursor = "";
        el.style.zIndex = z0;
        const d = desk.getState();
        if (!commit) {
          // Cancelled: the DOM goes back to where the store says the window is.
          const cur = d.windows[id];
          if (cur) apply(effectiveRect(cur, d.area, d.screen, top));
        }
        if (commit) {
          d.commitFrame(id, frame);
          if (t === "maximize") d.setMode(id, "maximized");
          else if (t) d.snap(id, t);
        }
        d.setInteracting(null);
        writeInset(el, contentRef.current);
      };
      const up = () => finish(true);
      const cancel = () => finish(false);

      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers can't be captured */
      }
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", up);
      target.addEventListener("pointercancel", cancel);
      cleanup.current = () => finish(false);
    },
    [id, frameRef, contentRef, liveRef],
  );

  const onTitlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (isInteractiveTarget(e.target)) return;
      run(e, "move");
    },
    [run],
  );

  const onHandlePointerDown = useCallback((dir: ResizeDir) => (e: ReactPointerEvent<HTMLElement>) => run(e, dir), [run]);

  return { onTitlePointerDown, onHandlePointerDown };
}
