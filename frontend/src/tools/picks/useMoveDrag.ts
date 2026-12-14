/**
 * Drag to move (docs/specs/picks-free.md §5, §7): shared by Lineup and the
 * elimination heats. Pointer events only (HTML5 drag and drop is reserved for
 * file drags, lib/fileDrag.ts). A press that moves 5 px or more becomes a drag
 * (so a click still clicks); the pointer is captured; Esc cancels; near the
 * top or bottom of the scroller it scrolls by itself. The hook knows no
 * geometry: the caller says which insertion slot (0..list.length) a point is
 * over, and draws the caret and the ghost.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useWindowKey } from "@/lib/shortcuts";
import { effectiveOrder, placeOf } from "./order";
import { usePicks } from "./store";

export const DRAG_THRESHOLD = 5;
export const EDGE = 48;
const MAX_SCROLL = 22;

export interface DragView {
  /** The pictures being moved. */
  items: number[];
  /** The pointer (client coordinates). */
  x: number;
  y: number;
  /** The insertion slot: before list[slot] (list.length = after the last). */
  slot: number;
}

export interface MoveDragOptions {
  /** The cards in the order they are drawn (item indexes). */
  list: readonly number[];
  /** What a drag that starts on this card moves. */
  itemsFor: (item: number) => number[];
  /** The insertion slot (0..list.length) under a client point; null = none. */
  locate: (x: number, y: number) => number | null;
  /** The scrolling box (for auto-scroll near its top and bottom). */
  scroller?: () => HTMLElement | null;
  /** Called with the moved pictures and the picture they go before (null = the end). Default: the store's moveItems. */
  onDrop?: (items: number[], before: number | null) => void;
}

/**
 * The picture a drop at `slot` goes before. At the end of a list that shows
 * only some of the pictures it is the first picture after the last shown one
 * that isn't moving (null = the very end), so "after the last card" means
 * just that.
 */
export function beforeForSlot(list: readonly number[], slot: number, moving: readonly number[]): number | null {
  if (slot < list.length) return list[Math.max(0, slot)] ?? null;
  const doc = usePicks.getState().doc;
  if (!doc) return null;
  const mv = new Set(moving);
  let last = -1;
  for (let k = list.length - 1; k >= 0; k--) {
    const i = list[k];
    if (i !== undefined && !mv.has(i)) {
      last = i;
      break;
    }
  }
  if (last < 0) return null;
  const order = effectiveOrder(doc);
  for (let p = placeOf(doc, last) + 1; p < order.length; p++) {
    const i = order[p];
    if (i !== undefined && !mv.has(i)) return i;
  }
  return null;
}

/** Scroll speed (px per frame, signed) for a pointer `dy` px below the scroller's top, in a box `h` tall. */
export function edgeSpeed(dy: number, h: number): number {
  if (dy < EDGE) return -Math.ceil((Math.min(EDGE, EDGE - dy) / EDGE) * MAX_SCROLL);
  if (dy > h - EDGE) return Math.ceil((Math.min(EDGE, dy - (h - EDGE)) / EDGE) * MAX_SCROLL);
  return 0;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The insertion slot for a point over a flow of cards (any number of rows):
 * the nearest card by centre, before it on its left half and after it on its
 * right half. null without cards.
 */
export function slotFromRects(rects: readonly Box[], x: number, y: number): number | null {
  let best = -1;
  let bestD = Infinity;
  rects.forEach((r, k) => {
    const dx = x - (r.left + r.width / 2);
    const dy = y - (r.top + r.height / 2);
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  });
  const r = rects[best];
  if (!r) return null;
  return x > r.left + r.width / 2 ? best + 1 : best;
}

/** Where to draw the insertion caret for `slot`: relative to `origin`, in the gap before card `slot` (or after the last card). */
export function caretAt(rects: readonly Box[], slot: number, origin: { left: number; top: number }, gap: number): { left: number; top: number; height: number } | null {
  const after = slot >= rects.length;
  const r = rects[after ? rects.length - 1 : slot];
  if (!r) return null;
  const edge = after ? r.left + r.width + gap / 2 : r.left - gap / 2;
  return { left: edge - origin.left - 1, top: r.top - origin.top, height: r.height };
}

interface Pending {
  item: number;
  x0: number;
  y0: number;
  id: number | undefined;
  el: Element | null;
}

export function useMoveDrag(opts: MoveDragOptions): {
  drag: DragView | null;
  /** Put on a card: `onPointerDown={start(item)}`. */
  start: (item: number) => (e: ReactPointerEvent<Element>) => void;
} {
  const [drag, setDrag] = useState<DragView | null>(null);
  const o = useRef(opts);
  o.current = opts;
  const cur = useRef<DragView | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  // Esc cancels a drag: only the focused desktop window gets keys (Phase 28 §11.2); the handler is the running drag's.
  const keyRef = useRef<((ev: KeyboardEvent) => void) | null>(null);
  useWindowKey("keydown", (ev) => keyRef.current?.(ev), { capture: true });

  useEffect(() => () => cleanup.current?.(), []);

  const start = useCallback(
    (item: number) => (e: ReactPointerEvent<Element>) => {
      if (e.button !== 0 || cleanup.current) return;
      const pending: Pending = { item, x0: e.clientX, y0: e.clientY, id: e.pointerId, el: e.currentTarget };
      let raf = 0;
      let last = { x: e.clientX, y: e.clientY };

      const slotNow = () => o.current.locate(last.x, last.y);
      const update = () => {
        if (!cur.current) return;
        const slot = slotNow();
        cur.current = { ...cur.current, x: last.x, y: last.y, slot: slot ?? cur.current.slot };
        setDrag(cur.current);
      };
      const loop = () => {
        const box = o.current.scroller?.();
        if (box && cur.current) {
          const r = box.getBoundingClientRect();
          const v = r.height > 0 ? edgeSpeed(last.y - r.top, r.height) : 0;
          if (v !== 0) {
            const before = box.scrollTop;
            box.scrollTop = before + v;
            if (box.scrollTop !== before) update();
          }
        }
        raf = requestAnimationFrame(loop);
      };
      const stop = (): DragView | null => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", cancel, true);
        keyRef.current = null;
        if (raf) cancelAnimationFrame(raf);
        try {
          if (pending.id !== undefined) pending.el?.releasePointerCapture?.(pending.id);
        } catch {
          /* already released */
        }
        cleanup.current = null;
        const was = cur.current;
        cur.current = null;
        setDrag(null);
        if (was) {
          // The click that follows the release belongs to the drag, not to the card.
          const swallow = (ev: Event) => ev.stopPropagation();
          window.addEventListener("click", swallow, { capture: true, once: true });
          window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        }
        return was;
      };
      const move = (ev: PointerEvent) => {
        if (pending.id !== undefined && ev.pointerId !== undefined && ev.pointerId !== pending.id) return;
        last = { x: ev.clientX, y: ev.clientY };
        if (!cur.current) {
          if (Math.hypot(ev.clientX - pending.x0, ev.clientY - pending.y0) < DRAG_THRESHOLD) return;
          const items = o.current.itemsFor(pending.item);
          cur.current = { items, x: ev.clientX, y: ev.clientY, slot: slotNow() ?? 0 };
          try {
            if (pending.id !== undefined) pending.el?.setPointerCapture?.(pending.id);
          } catch {
            /* the pointer is gone */
          }
          raf = requestAnimationFrame(loop);
          setDrag(cur.current);
          return;
        }
        update();
      };
      const up = () => {
        const slot = cur.current ? (slotNow() ?? cur.current.slot) : -1;
        const was = stop();
        if (was && slot >= 0) {
          const drop = o.current.onDrop ?? ((items, before) => usePicks.getState().moveItems(items, before));
          drop(was.items, beforeForSlot(o.current.list, slot, was.items));
        }
      };
      const cancel = () => void stop();
      const key = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape" || !cur.current) return;
        ev.preventDefault();
        ev.stopPropagation();
        stop();
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", cancel, true);
      keyRef.current = key;
      cleanup.current = () => void stop();
    },
    [],
  );

  return { drag, start };
}
