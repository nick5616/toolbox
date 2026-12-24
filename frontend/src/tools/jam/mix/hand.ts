/** A fader under a hand: drag (Shift for fine), wheel, arrows, Home and End, double-click for "as recorded". */
import { useEffect, useRef } from "react";
import { PAD } from "./water";

export function useFader(label: string, value: number, set: (v: number) => void, tapGhost?: () => void) {
  const el = useRef<HTMLDivElement>(null);
  const state = useRef({ value, set });
  state.current = { value, set };
  const drag = useRef<{ y: number; v: number; from: number; ghost: boolean } | null>(null);
  const to = (v: number) => {
    const next = Math.max(0, Math.min(1, v));
    state.current.value = next;
    state.current.set(next);
  };
  const toRef = useRef(to);
  toRef.current = to;
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    // not passive, so the row doesn't scroll under the wheel
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      toRef.current(state.current.value - Math.sign(e.deltaY) * (e.shiftKey ? 0.008 : 0.04));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);
  return {
    ref: el,
    role: "slider" as const,
    tabIndex: 0,
    "aria-label": label,
    "aria-orientation": "vertical" as const,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": Math.round(value * 100),
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.focus({ preventScroll: true });
      drag.current = { y: e.clientY, v: state.current.value, from: e.clientY, ghost: !!(e.target as HTMLElement).dataset.ghost };
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (!d) return;
      // a tap on a ghost takes it back; only a real drag moves the fader
      if (d.ghost && Math.abs(e.clientY - d.from) < 4) return;
      d.ghost = false;
      const travel = Math.max(80, e.currentTarget.clientHeight - PAD * 2);
      // relative, so pressing Shift mid-drag doesn't jump
      d.v = Math.max(0, Math.min(1, d.v + (d.y - e.clientY) / (e.shiftKey ? travel * 6 : travel)));
      d.y = e.clientY;
      to(d.v);
    },
    onPointerUp() {
      if (drag.current?.ghost) tapGhost?.();
      drag.current = null;
    },
    onPointerCancel: () => void (drag.current = null),
    onDoubleClick: () => to(0.8),
    onKeyDown(e: React.KeyboardEvent) {
      const step = e.shiftKey ? 0.008 : 0.04;
      const v = state.current.value;
      const next = e.key === "ArrowUp" ? v + step : e.key === "ArrowDown" ? v - step : e.key === "PageUp" ? v + 0.2 : e.key === "PageDown" ? v - 0.2 : e.key === "Home" ? 0 : e.key === "End" ? 1 : null;
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      to(next);
    },
  };
}

/** Where 0..1 stands inside a fader's box, as CSS. */
export const at = (v: number): string => `calc(${PAD}px + (100% - ${PAD * 2}px) * ${v.toFixed(3)})`;
