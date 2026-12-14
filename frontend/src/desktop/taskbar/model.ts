/**
 * The taskbar's pure model (Phase 28 §6.1): which buttons there are and in what
 * order, what state each is in, how much of its background a job fills, and
 * what fits. No React and no stores, so every rule is table-tested.
 */
import { openToolWindow } from "@/state/windows";
import { isApp, windowIdOf } from "../apps";
import type { AppId, WindowId, WindowState } from "../types";

/** Hidden helper modules whose jobs belong to a visible app's button. */
const JOB_APP_ALIAS: Readonly<Record<string, AppId>> = {
  "lan-receive": "lan-share",
  "unwatermark-estimate": "unwatermark",
  "picks-analyze": "picks",
  "paint-ai": "paint",
  "grade-spots": "grade",
};

/** The window (button) a module's jobs belong to. */
export function jobWindowId(moduleId: string): WindowId {
  return windowIdOf(JOB_APP_ALIAS[moduleId] ?? moduleId);
}

export type ButtonState = "idle" | "running" | "focused" | "minimized" | "asleep" | "popped";

export interface TaskbarItem {
  /** The window id the button stands for (the family root). */
  id: WindowId;
  /** The app shown (a running window's current family member, else the pinned app). */
  app: AppId;
  pinned: boolean;
  /** A desktop window is open. */
  running: boolean;
  /** The key of the OS window the app lives in ("tool:<id>"), or null. */
  popped: string | null;
}

/**
 * Pinned apps first, in the user's order, then the other running apps in open
 * order, then apps that live only in an OS window of their own.
 */
export function taskbarItems(
  pins: readonly AppId[],
  windows: Readonly<Record<WindowId, Pick<WindowState, "id" | "app" | "openedAt">>>,
  osWindows: readonly string[],
  isKnown: (app: AppId) => boolean = (a) => isApp(a),
): TaskbarItem[] {
  const out: TaskbarItem[] = [];
  const seen = new Set<WindowId>();
  const poppedOf = (app: AppId): string | null => openToolWindow(app, osWindows as string[]);
  for (const pin of pins) {
    if (!isKnown(pin)) continue;
    const id = windowIdOf(pin);
    if (seen.has(id)) continue;
    seen.add(id);
    const w = windows[id];
    out.push({ id, app: w?.app ?? pin, pinned: true, running: !!w, popped: poppedOf(w?.app ?? pin) });
  }
  const running = Object.values(windows)
    .filter((w) => !seen.has(w.id))
    .sort((a, b) => a.openedAt - b.openedAt);
  for (const w of running) {
    seen.add(w.id);
    out.push({ id: w.id, app: w.app, pinned: false, running: true, popped: poppedOf(w.app) });
  }
  for (const key of osWindows) {
    if (!key.startsWith("tool:")) continue;
    const app = key.slice("tool:".length);
    const id = windowIdOf(app);
    if (seen.has(id) || !isKnown(app)) continue;
    seen.add(id);
    out.push({ id, app, pinned: false, running: false, popped: key });
  }
  return out;
}

/** The §6.1 state table (popped out wins, then asleep/minimised, then focus). */
export function buttonState(w: Pick<WindowState, "minimized" | "awake"> | undefined, focused: boolean, popped: boolean): ButtonState {
  if (popped) return "popped";
  if (!w) return "idle";
  if (!w.awake) return "asleep";
  if (w.minimized) return "minimized";
  return focused ? "focused" : "running";
}

/** What a button does when clicked (Windows taskbar semantics). */
export type ClickAction = "open" | "focus" | "minimize" | "focus-os";

export function clickAction(item: Pick<TaskbarItem, "running" | "popped">, state: ButtonState): ClickAction {
  if (item.popped) return "focus-os";
  if (!item.running) return "open";
  return state === "focused" ? "minimize" : "focus";
}

export interface JobLike {
  moduleId: string;
  status: string;
  progress: number;
  quiet?: boolean;
}

export interface WindowJobs {
  /** Queued + running jobs of the window's app (quiet ones aren't counted). */
  active: number;
  /** 0..1 aggregate of the determinate ones; -1 when every active job is indeterminate; 0 when none. */
  fill: number;
}

/** Aggregates one window's active jobs (queued count as 0, indeterminate ones are left out of the mean). */
export function windowJobs(jobs: Iterable<JobLike>, id: WindowId, activeStatuses: readonly string[]): WindowJobs {
  let active = 0;
  let sum = 0;
  let determinate = 0;
  for (const j of jobs) {
    if (j.quiet || !activeStatuses.includes(j.status) || jobWindowId(j.moduleId) !== id) continue;
    active++;
    if (j.progress >= 0) {
      sum += Math.min(1, j.progress);
      determinate++;
    }
  }
  if (active === 0) return { active: 0, fill: 0 };
  if (determinate === 0) return { active, fill: -1 };
  return { active, fill: Math.round((sum / determinate) * 100) / 100 };
}

/** The widths the layout uses (CSS px). */
export const ICON_BUTTON_W = 44;
export const LABEL_BUTTON_W = 140;
export const BUTTON_GAP = 2;

export interface Fit {
  /** Running apps show their label. */
  labels: boolean;
  visible: TaskbarItem[];
  overflow: TaskbarItem[];
}

const span = (n: number) => (n > 0 ? n * ICON_BUTTON_W + (n - 1) * BUTTON_GAP : 0);

/**
 * What fits in `width` px: labels drop first, then the extra buttons go into
 * the overflow menu (the focused one is always kept visible). A width of 0
 * (not measured yet) means everything fits.
 */
export function fitButtons(items: readonly TaskbarItem[], width: number, focusedId: WindowId | null): Fit {
  if (width <= 0) return { labels: true, visible: [...items], overflow: [] };
  const labelled = items.reduce((sum, it) => sum + (it.running ? LABEL_BUTTON_W : ICON_BUTTON_W) + BUTTON_GAP, -BUTTON_GAP);
  if (labelled <= width) return { labels: true, visible: [...items], overflow: [] };
  if (span(items.length) <= width) return { labels: false, visible: [...items], overflow: [] };
  // Room for the ⋯ button too.
  const room = Math.max(0, Math.floor((width - ICON_BUTTON_W) / (ICON_BUTTON_W + BUTTON_GAP)));
  const visible = items.slice(0, room);
  const focused = items.find((it) => it.id === focusedId);
  if (focused && room > 0 && !visible.includes(focused)) visible[room - 1] = focused;
  const shown = new Set(visible);
  return { labels: false, visible, overflow: items.filter((it) => !shown.has(it)) };
}

/** Moves `app` to just before `before` (or to the end when `before` is null/absent). Adds it when it isn't pinned yet. */
export function reorderPins(pins: readonly AppId[], app: AppId, before: AppId | null): AppId[] {
  const rest = pins.filter((p) => p !== app);
  const at = before ? rest.indexOf(before) : -1;
  if (at < 0) return [...rest, app];
  return [...rest.slice(0, at), app, ...rest.slice(at)];
}

/** Mod+n: the n-th taskbar app (1-based), or null. */
export function digitItem(items: readonly TaskbarItem[], n: number): TaskbarItem | null {
  return items[n - 1] ?? null;
}

type Mode = "normal" | "maximized" | "fullscreen";

/**
 * Whether the taskbar hides itself (§6.4): `always`; or `short` while the
 * focused window is maximised and the main window is shorter than 760 px.
 * A full-screen window covers it regardless.
 */
export function shouldAutoHide(mode: "never" | "short" | "always", focusedMode: Mode | null, screenHeight: number): boolean {
  if (focusedMode === "fullscreen") return true;
  if (mode === "always") return true;
  if (mode === "short") return focusedMode === "maximized" && screenHeight < 760;
  return false;
}

/** The Today flyout is needed when the widget column is hidden (desktop < 1280 px) or covered by the focused window. */
export function needsTodayFlyout(areaWidth: number, focusedMode: Mode | null): boolean {
  return areaWidth < 1280 || focusedMode === "maximized" || focusedMode === "fullscreen";
}
