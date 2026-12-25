/** A wide slider under a hand: press where you want it, or drag from where it is (Shift for fine); wheel, arrows, Home and End; double-click for all or nothing. */
import { useEffect, useRef } from "react";

export function useSlide(label: string, value: number, set: (v: number) => void) {
  const el = useRef<HTMLDivElement>(null);
  const state = useRef({ value, set });
  state.current = { value, set };
  const drag = useRef<{ x: number; from: number; v: number; moved: boolean } | null>(null);
  const last = useRef({ t: 0, was: 0 });
  const to = (v: number) => {
    const next = Math.max(0, Math.min(1, v < 0.015 ? 0 : v));
    state.current.value = next;
    state.current.set(next);
  };
  const toRef = useRef(to);
  toRef.current = to;
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const wheel = (e: WheelEvent) => {
      // a plain wheel scrolls the board; with Ctrl or Alt, or once it is focused, it turns this
      if (!e.ctrlKey && !e.altKey && document.activeElement !== node) return;
      e.preventDefault();
      toRef.current(state.current.value - Math.sign(e.deltaY || e.deltaX) * (e.shiftKey ? 0.01 : 0.05));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);
  return {
    ref: el,
    role: "slider" as const,
    tabIndex: 0,
    "aria-label": label,
    "aria-orientation": "horizontal" as const,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": Math.round(value * 100),
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.focus({ preventScroll: true });
      drag.current = { x: e.clientX, from: e.clientX, v: state.current.value, moved: false };
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (!d || (!d.moved && Math.abs(e.clientX - d.from) < 3)) return;
      d.moved = true;
      const wide = Math.max(60, e.currentTarget.clientWidth);
      d.v = Math.max(0, Math.min(1, d.v + (e.clientX - d.x) / (e.shiftKey ? wide * 6 : wide)));
      d.x = e.clientX;
      to(d.v);
    },
    onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      drag.current = null;
      if (!d || d.moved) return;
      if (e.timeStamp - last.current.t < 350) {
        last.current.t = 0;
        return to(last.current.was > 0.5 ? 0 : 1);
      }
      last.current = { t: e.timeStamp, was: state.current.value };
      const box = e.currentTarget.getBoundingClientRect();
      const at = (e.clientX - box.left) / Math.max(1, box.width);
      to(at > 0.96 ? 1 : at);
    },
    onPointerCancel: () => void (drag.current = null),
    onKeyDown(e: React.KeyboardEvent) {
      const step = e.shiftKey ? 0.01 : 0.05;
      const v = state.current.value;
      const next = e.key === "ArrowRight" || e.key === "ArrowUp" ? v + step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? v - step : e.key === "PageUp" ? v + 0.2 : e.key === "PageDown" ? v - 0.2 : e.key === "Home" ? 0 : e.key === "End" ? 1 : null;
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      to(next);
    },
  };
}
