/**
 * The widgets as data (Phase 28 §8.2): names, order and on/off edits over
 * `usePrefs().widgets`, shared by the widget menus, Settings → Desktop and the
 * desktop's context menu.
 */
import { usePrefs, type WidgetId } from "../prefs";

/** The desktop is wide enough for the 320 px column at this width (SPEC §8.2). */
export const WIDGET_COLUMN_MIN_AREA = 1280;
export const WIDGET_COLUMN_WIDTH = 320;

export const WIDGET_META: Record<WidgetId, { title: string; icon: string; tip: string }> = {
  jobs: { title: "Working on it", icon: "loader", tip: "Running and queued jobs, and the last few that finished" },
  needs: { title: "Needs you", icon: "hand", tip: "Pipeline steps, reviews and failed jobs waiting for you" },
  results: { title: "Latest results", icon: "image", tip: "The last files your tools made; drag one into a tool" },
  continue: { title: "Pick up again", icon: "history", tip: "Your most recent projects" },
  next: { title: "Next up", icon: "calendar-clock", tip: "Scheduled pipeline runs, watch folders and your Focus session" },
  inbox: { title: "Inbox", icon: "inbox", tip: "Things you captured that wait to be sorted; shows only when there are some" },
  actions: { title: "Next actions", icon: "list-checks", tip: "The next thing to do in each of your projects" },
  later: { title: "Continue", icon: "play", tip: "The video, article or file you were in the middle of in Later" },
  resurface: { title: "Resurface", icon: "lightbulb", tip: "One older note or board each day" },
};

type WidgetPrefs = { id: WidgetId; on: boolean }[];

/** Moves a widget one place up or down among the ones that are showing (no-op at the ends). */
export function moveWidget(widgets: WidgetPrefs, id: WidgetId, dir: -1 | 1, skipOff = true): WidgetPrefs {
  const i = widgets.findIndex((w) => w.id === id);
  if (i < 0) return widgets;
  let j = i + dir;
  while (skipOff && j >= 0 && j < widgets.length && !widgets[j]?.on) j += dir;
  if (j < 0 || j >= widgets.length) return widgets;
  const next = widgets.slice();
  const a = next[i];
  const b = next[j];
  if (!a || !b) return widgets;
  next[i] = b;
  next[j] = a;
  return next;
}

export function setWidgetOn(widgets: WidgetPrefs, id: WidgetId, on: boolean): WidgetPrefs {
  return widgets.map((w) => (w.id === id ? { ...w, on } : w));
}

export function hideWidget(id: WidgetId): void {
  const p = usePrefs.getState();
  p.setWidgets(setWidgetOn(p.widgets, id, false));
}

export function shiftWidget(id: WidgetId, dir: -1 | 1): void {
  const p = usePrefs.getState();
  p.setWidgets(moveWidget(p.widgets, id, dir));
}

/** Turns every widget on or off (the desktop menu's Show/Hide widgets). */
export function setAllWidgets(on: boolean): void {
  const p = usePrefs.getState();
  p.setWidgets(p.widgets.map((w) => ({ ...w, on })));
}

/** Whether the right-hand column would show anything. */
export function anyWidgetOn(widgets: WidgetPrefs): boolean {
  return widgets.some((w) => w.on);
}
