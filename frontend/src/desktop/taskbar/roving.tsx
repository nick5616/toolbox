/**
 * Roving tabindex for the taskbar's toolbar (Phase 28 §16): one stop in the
 * Tab order, arrows move between the buttons, the last one used keeps the stop.
 */
import { createContext, useCallback, useContext, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";

interface Roving {
  current: string;
  setCurrent: (key: string) => void;
}

const RovingContext = createContext<Roving | null>(null);

export function RovingProvider({ initial, children }: { initial: string; children: ReactNode }) {
  const [current, setCurrent] = useState(initial);
  const value = useMemo(() => ({ current, setCurrent }), [current]);
  return <RovingContext.Provider value={value}>{children}</RovingContext.Provider>;
}

/** Props for one stop of the toolbar. Outside a provider every button is a normal Tab stop. */
export function useRoving(key: string): { tabIndex: number; onFocus: () => void; "data-roving": string } {
  const r = useContext(RovingContext);
  const onFocus = useCallback(() => r?.setCurrent(key), [r, key]);
  return { tabIndex: !r || r.current === key ? 0 : -1, onFocus, "data-roving": key };
}

/** Arrow / Home / End navigation among the `[data-roving]` elements of a toolbar. */
export function rovingKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  const target = e.target as HTMLElement;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
  const stops = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-roving]")).filter((el) => !el.closest("[role='menu'],[role='dialog']"));
  const at = stops.indexOf(target.closest<HTMLElement>("[data-roving]") ?? target);
  if (stops.length === 0) return;
  let next = at;
  if (e.key === "ArrowRight") next = (at + 1) % stops.length;
  else if (e.key === "ArrowLeft") next = (at - 1 + stops.length) % stops.length;
  else if (e.key === "Home") next = 0;
  else next = stops.length - 1;
  e.preventDefault();
  stops[next]?.focus();
}
