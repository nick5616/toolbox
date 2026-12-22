/** Turning a knob: drag (up or right), wheel, arrows, Page keys, Home and End. */
import { useRef } from "react";
import type * as React from "react";
import type { EffectKnobProps } from "./types";

export function useKnob({ label, value, text, onChange }: EffectKnobProps) {
  const drag = useRef<{ id: number; y: number; x: number; v: number } | null>(null);
  const live = useRef(value);
  live.current = value;
  const step = (d: number) => onChange(Math.max(0, Math.min(1, live.current + d)), "move");
  return {
    role: "slider" as const,
    tabIndex: 0,
    "aria-label": label,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": Math.round(value * 100),
    "aria-valuetext": text,
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      if (e.button !== 0 || (e.target as HTMLElement).closest("[data-knob-value]")) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { id: e.pointerId, y: e.clientY, x: e.clientX, v: live.current };
      onChange(live.current, "start");
    },
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const travel = d.y - e.clientY + (e.clientX - d.x) * 0.5;
      onChange(Math.max(0, Math.min(1, d.v + travel / (e.shiftKey ? 900 : 180))), "move");
    },
    onPointerUp() {
      if (!drag.current) return;
      drag.current = null;
      onChange(live.current, "end");
    },
    onPointerCancel() {
      if (!drag.current) return;
      drag.current = null;
      onChange(live.current, "end");
    },
    onWheel(e: React.WheelEvent) {
      step(-Math.sign(e.deltaY) * 0.03);
    },
    onKeyDown(e: React.KeyboardEvent) {
      const by: Record<string, number> = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 };
      const d = by[e.key];
      if (d === undefined) return;
      e.preventDefault();
      step(d * (e.shiftKey && Math.abs(d) < 0.05 ? 0.25 : 1));
    },
  };
}
