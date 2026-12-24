/** What Jam's trays share: a control's value, the frame loop, turning with the hand. */
import { useSeen } from "@/desktop/window/frames";
import { useEffect, useRef, useState } from "react";
import { control, format, toNorm, toReal, type ControlDef } from "../controls";
import { jamBoard, useJam } from "../store";

export interface Held {
  def: ControlDef;
  /** Real value, counting what waits for its beat. */
  value: number;
  rest: number;
  /** Waiting for its beat or bar. */
  waiting: boolean;
  text: string;
}

export function useControl(target: string, id: string): Held {
  const def = control(id)!;
  const value = useJam((j) => j.pending[`${target}/${id}`] ?? j.values[`${target}/${id}`]);
  const waiting = useJam((j) => `${target}/${id}` in j.pending);
  // A channel's volume rests at its own level.
  const rest = useJam((j) => (id === "gain" ? (j.channels.find((c) => c.id === target)?.gainDb ?? def.neutral) : def.neutral));
  const v = value ?? rest;
  return { def, value: v, rest, waiting, text: format(def, v) };
}

export const put = (target: string, id: string, value: number): void => jamBoard().set(target, id, value);

/** One loop for every picture in the trays; hidden pages draw nothing. */
const drawers = new Set<(t: number) => void>();
let running = 0;
function frame(t: number): void {
  for (const d of drawers) d(t);
  running = drawers.size ? requestAnimationFrame(frame) : 0;
}
export function useFrame(draw: (t: number) => void): void {
  const ref = useRef(draw);
  ref.current = draw;
  const seen = useSeen();
  useEffect(() => {
    const d = (t: number) => void (seen.current && ref.current(t));
    drawers.add(d);
    if (!running) running = requestAnimationFrame(frame);
    return () => void drawers.delete(d);
  }, [seen]);
}

export function useReduced(): boolean {
  const [reduced, set] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const m = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!m) return;
    const on = () => set(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

export type Taper = { toPos(v: number): number; toValue(p: number): number };
export const linearTaper = (def: ControlDef): Taper => ({ toPos: (v) => toNorm(def, v), toValue: (p) => toReal(def, p) });

/** A volume fader's travel: most of it where mixing happens. */
const FADER: Array<[number, number]> = [[0, -60], [0.2, -30], [0.45, -15], [0.75, 0], [1, 6]];
export const faderTaper: Taper = {
  toPos(v) {
    for (let i = 1; i < FADER.length; i++) {
      const [p0, d0] = FADER[i - 1]!;
      const [p1, d1] = FADER[i]!;
      if (v <= d1) return Math.max(0, p0 + ((v - d0) / (d1 - d0)) * (p1 - p0));
    }
    return 1;
  },
  toValue(p) {
    for (let i = 1; i < FADER.length; i++) {
      const [p0, d0] = FADER[i - 1]!;
      const [p1, d1] = FADER[i]!;
      if (p <= p1) return d0 + (Math.max(0, p - p0) / (p1 - p0)) * (d1 - d0);
    }
    return 6;
  },
};

export interface AdjustOptions {
  taper?: Taper;
  /** Pixels of drag for the whole travel. */
  travel?: number;
  axis?: "x" | "y";
  /** Positions this close to rest stick there while dragging. */
  detent?: number;
  onRelease?(): void;
}

/**
 * Everything a knob or fader does with a hand: drag (Shift for fine), wheel,
 * arrows, Home and End, Delete or double-click to rest. Returns props for the
 * element that is the slider.
 */
export function useAdjust(label: string, target: string, id: string, opts: AdjustOptions = {}) {
  const held = useControl(target, id);
  const taper = opts.taper ?? linearTaper(held.def);
  const pos = taper.toPos(held.value);
  const restPos = taper.toPos(held.rest);
  const state = useRef({ pos, restPos, taper });
  state.current = { pos, restPos, taper };
  const drag = useRef<{ at: number; pos: number } | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const travel = opts.travel ?? 150;
  const axis = opts.axis ?? "y";

  const to = (p: number) => {
    const { taper: t } = state.current;
    const next = Math.max(0, Math.min(1, p));
    state.current.pos = next;
    put(target, id, t.toValue(next));
  };
  const rest = () => put(target, id, held.rest);
  const toRef = useRef(to);
  toRef.current = to;

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    // Not passive, so the tray doesn't scroll under the wheel.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = -(e.deltaY || e.deltaX);
      if (d) toRef.current(state.current.pos + Math.sign(d) * (e.shiftKey ? 0.005 : 0.025));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);

  const props = {
    ref: el,
    role: "slider" as const,
    tabIndex: 0,
    "aria-label": label,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": Math.round(pos * 100),
    "aria-valuetext": held.text,
    "aria-orientation": axis === "y" ? ("vertical" as const) : ("horizontal" as const),
    "data-moved": Math.abs(pos - restPos) > 0.004 || undefined,
    "data-waiting": held.waiting || undefined,
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      e.currentTarget.focus({ preventScroll: true });
      drag.current = { at: axis === "y" ? -e.clientY : e.clientX, pos: state.current.pos };
      // The touch itself is logged, so a move starts where the hand did.
      to(state.current.pos);
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (!d) return;
      const now = axis === "y" ? -e.clientY : e.clientX;
      // Relative, so pressing Shift mid-drag doesn't jump.
      d.pos = Math.max(0, Math.min(1, d.pos + (now - d.at) / (e.shiftKey ? travel * 6 : travel)));
      d.at = now;
      const stick = opts.detent ?? 0.018;
      to(!e.shiftKey && Math.abs(d.pos - state.current.restPos) < stick ? state.current.restPos : d.pos);
    },
    onPointerUp() {
      if (drag.current) opts.onRelease?.();
      drag.current = null;
    },
    onPointerCancel() {
      if (drag.current) opts.onRelease?.();
      drag.current = null;
    },
    onDoubleClick: rest,
    onKeyDown(e: React.KeyboardEvent) {
      const step = e.shiftKey ? 0.005 : 0.025;
      let next: number | null = null;
      if (e.key === "ArrowUp" || e.key === "ArrowRight") next = state.current.pos + step;
      else if (e.key === "ArrowDown" || e.key === "ArrowLeft") next = state.current.pos - step;
      else if (e.key === "PageUp") next = state.current.pos + 0.1;
      else if (e.key === "PageDown") next = state.current.pos - 0.1;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = 1;
      else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        return rest();
      }
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      to(next);
    },
    onKeyUp(e: React.KeyboardEvent) {
      if (e.key.startsWith("Arrow") || e.key.startsWith("Page") || e.key === "Home" || e.key === "End") opts.onRelease?.();
    },
  };
  return { held, pos, restPos, props };
}

/** A typed value: "-6", "kill", "40%", "128" (BPM, for tempo). null = not understood. */
export function parseValue(def: ControlDef, text: string, bpm: number): number | null {
  const s = text.trim().toLowerCase().replace("−", "-");
  if ((def.id.startsWith("eq.") && /^(kill|off)/.test(s)) || (def.id === "gain" && /^(silent|off|-inf)/.test(s))) return def.min;
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return null;
  if (def.id === "tempo") return n > 20 ? n / bpm : n;
  if (def.unit === "dB") return n;
  if (def.id === "filter") return Math.max(-1, Math.min(1, n / 100));
  return toReal(def, n / 100);
}
