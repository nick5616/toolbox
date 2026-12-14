/**
 * The sleep policy (Phase 28 §4.7): nobody should have to think about memory.
 * A window that is out of the way gives back its tree and comes back on click.
 *
 * - minimised for `sleepMinutes` → sleeps;
 * - more than `AWAKE_CAP` awake windows (heavy apps count 2) → the least
 *   recently focused one that is minimised or fully covered sleeps; if none
 *   is, the least recently focused one that isn't the focused window;
 * - never the focused window, never one holding a keep-awake.
 *
 * `pickSleepers` is pure; `startSleepPolicy` runs it on store changes and a
 * 30 s tick, one window at a time (each runs its `useBeforePopOut` flushers).
 */
import { HEAVY_APPS } from "./apps";
import { usePrefs } from "./prefs";
import { isWindowVisible, useDesktop } from "./store";
import type { DesktopState, WindowId, WindowState } from "./types";

/** Awake windows allowed before the least recently used one sleeps. */
export const AWAKE_CAP = 6;
export const HEAVY_WEIGHT = 2;
export const SLEEP_TICK_MS = 30_000;
/** Dev builds only: minutes (fractions allowed) overriding Settings, for QA (`TOOLBOX_DESKTOP_SLEEP_MIN` can't reach the webview). */
export const SLEEP_OVERRIDE_KEY = "toolbox.desktop.sleepMinOverride";

export const weightOf = (w: Pick<WindowState, "app">): number => (HEAVY_APPS.has(w.app) ? HEAVY_WEIGHT : 1);

const holdsAwake = (w: WindowState): boolean => Object.keys(w.keepAwake).length > 0;

export interface SleepPolicyOptions {
  now: number;
  /** How long a window stays minimised before it sleeps, in ms. */
  minimizedMs: number;
  cap?: number;
}

/** The windows that should sleep now, in the order to sleep them. */
export function pickSleepers(s: Pick<DesktopState, "windows" | "order" | "focused">, o: SleepPolicyOptions): WindowId[] {
  const cap = o.cap ?? AWAKE_CAP;
  const chosen: WindowId[] = [];
  const eligible = (w: WindowState) => w.awake && w.id !== s.focused && !holdsAwake(w) && !chosen.includes(w.id);

  for (const id of s.order) {
    const w = s.windows[id];
    if (w && eligible(w) && w.minimized && w.minimizedAt > 0 && o.minimizedMs > 0 && o.now - w.minimizedAt >= o.minimizedMs) chosen.push(id);
  }

  let total = 0;
  for (const id of s.order) {
    const w = s.windows[id];
    if (w && w.awake && !chosen.includes(id)) total += weightOf(w);
  }
  const lru = (ids: WindowState[]): WindowState | undefined => ids.sort((a, b) => a.focusSeq - b.focusSeq || a.openedAt - b.openedAt)[0];
  while (total > cap) {
    const all = s.order.map((id) => s.windows[id]).filter((w): w is WindowState => !!w && eligible(w));
    const out = lru(all.filter((w) => w.minimized || !isWindowVisible(s, w.id))) ?? lru(all);
    if (!out) break;
    chosen.push(out.id);
    total -= weightOf(out);
  }
  return chosen;
}

/** The minimised-for time in ms: Settings' minutes, or the dev override. */
export function minimizedMs(): number {
  if (import.meta.env.DEV && typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(SLEEP_OVERRIDE_KEY);
    const n = raw ? Number.parseFloat(raw) : NaN;
    if (Number.isFinite(n) && n > 0) return n * 60_000;
  }
  return usePrefs.getState().sleepMinutes * 60_000;
}

let running = false;

/** Applies the policy once. Resolves when the windows it chose have slept (or refused). */
export async function evaluateSleep(now: number = Date.now()): Promise<WindowId[]> {
  if (running) return [];
  running = true;
  const slept: WindowId[] = [];
  try {
    const picks = pickSleepers(useDesktop.getState(), { now, minimizedMs: minimizedMs() });
    for (const id of picks) {
      // The world may have changed while an earlier window flushed.
      const w = useDesktop.getState().windows[id];
      if (!w || !w.awake || useDesktop.getState().focused === id) continue;
      if (await useDesktop.getState().sleep(id)) slept.push(id);
    }
  } finally {
    running = false;
  }
  return slept;
}

/** Runs the policy on window changes (coalesced) and every 30 s. Returns the stop function. */
export function startSleepPolicy(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void evaluateSleep(), 50);
  };
  const unsub = useDesktop.subscribe((s, p) => {
    if (s.windows !== p.windows || s.focused !== p.focused || s.order !== p.order) schedule();
  });
  const tick = setInterval(() => void evaluateSleep(), SLEEP_TICK_MS);
  schedule();
  return () => {
    clearTimeout(timer);
    clearInterval(tick);
    unsub();
  };
}
