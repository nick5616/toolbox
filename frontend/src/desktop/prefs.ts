/**
 * Desktop preferences (Phase 28 §13): taskbar pins, desktop shortcuts,
 * widgets, wallpaper, auto-hide, session restore, sleep minutes. Saved in
 * `localStorage["toolbox.desktop.prefs"]` (per workspace) by the main window
 * only. The window session (open windows, frames) is W1's `persist.ts` under
 * `toolbox.desktop`. FROZEN shape in W0; W2 (pins, auto-hide) and W3
 * (shortcuts, widgets, wallpaper, Settings → Desktop) use the actions.
 */
import { create } from "zustand";
import { currentWindow } from "@/lib/windows";
import type { AppId } from "./types";

export type WidgetId = "jobs" | "needs" | "results" | "continue" | "next" | "inbox" | "actions" | "later" | "resurface";
/** New ids go at the end: `parsePrefs` appends any a saved list lacks, switched on. */
export const WIDGET_IDS: readonly WidgetId[] = ["jobs", "needs", "results", "continue", "next", "inbox", "actions", "later", "resurface"];

export interface DesktopShortcut {
  kind: "tool" | "pipeline";
  /** A module/app id, or a pipeline id. */
  id: string;
  /** A label the user gave it ("" = the tool's or pipeline's name). */
  label: string;
  col: number;
  row: number;
}

export type Wallpaper = { kind: "gradient" } | { kind: "picture"; path: string };
export type AutoHide = "never" | "short" | "always";
/** Forge's light level (Part B §B1.3): lively (default) | calm | off. */
export type LightLevel = "lively" | "calm" | "off";

export interface DesktopPrefs {
  v: 1;
  pins: AppId[];
  shortcuts: DesktopShortcut[];
  widgets: { id: WidgetId; on: boolean }[];
  wallpaper: Wallpaper;
  autoHide: AutoHide;
  /** Reopen windows at start (asleep except the focused one). */
  restore: boolean;
  /** A minimised window sleeps after this many minutes (5–120). */
  sleepMinutes: number;
  /** Settings → Appearance → Reduce motion (on top of the OS setting). */
  reduceMotion: boolean;
  /** How much the Forge light glows and moves (§B1.3). */
  light: LightLevel;
  /** Desktop tool groups the user collapsed (§23), by category id. */
  collapsedGroups: string[];
}

interface PrefsStore extends DesktopPrefs {
  setPins: (pins: AppId[]) => void;
  togglePin: (app: AppId) => void;
  setShortcuts: (s: DesktopShortcut[]) => void;
  setWidgets: (w: { id: WidgetId; on: boolean }[]) => void;
  setWallpaper: (w: Wallpaper) => void;
  setAutoHide: (a: AutoHide) => void;
  setRestore: (on: boolean) => void;
  setSleepMinutes: (m: number) => void;
  setReduceMotion: (on: boolean) => void;
  setLight: (l: LightLevel) => void;
  toggleGroup: (id: string) => void;
}

const KEY = "toolbox.desktop.prefs";
const UI_KEY = "toolbox.ui";

export const DEFAULT_PINS: readonly AppId[] = ["library", "pipelines"];

function defaults(): DesktopPrefs {
  return {
    v: 1,
    pins: [...DEFAULT_PINS],
    shortcuts: [],
    widgets: WIDGET_IDS.map((id) => ({ id, on: true })),
    wallpaper: { kind: "gradient" },
    autoHide: "short",
    restore: true,
    sleepMinutes: 20,
    reduceMotion: false,
    light: "lively",
    collapsedGroups: [],
  };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** First run of the desktop: pins and shortcuts from the old sidebar (`toolbox.ui` pinned + recent tools). */
export function migrateFromUI(raw: unknown): DesktopPrefs {
  const p = defaults();
  const ui = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const pinned = strings(ui.pinned);
  const recent = strings(ui.recentTools);
  p.pins = [...new Set([...DEFAULT_PINS, ...pinned])];
  const tools = [...new Set([...pinned, ...recent.slice(0, 4)])];
  p.shortcuts = tools.map((id, i) => ({ kind: "tool", id, label: "", col: i, row: 0 }));
  return p;
}

/** Field-by-field validation: anything malformed falls back to its default. Never throws. */
export function parsePrefs(raw: unknown): DesktopPrefs {
  const d = defaults();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const pins = strings(r.pins);
  const shortcuts = Array.isArray(r.shortcuts)
    ? r.shortcuts.flatMap((s): DesktopShortcut[] => {
        if (!s || typeof s !== "object") return [];
        const o = s as Record<string, unknown>;
        if ((o.kind !== "tool" && o.kind !== "pipeline") || typeof o.id !== "string") return [];
        const col = typeof o.col === "number" && o.col >= 0 ? Math.floor(o.col) : 0;
        const row = typeof o.row === "number" && o.row >= 0 ? Math.floor(o.row) : 0;
        return [{ kind: o.kind, id: o.id, label: typeof o.label === "string" ? o.label : "", col, row }];
      })
    : d.shortcuts;
  const widgets = Array.isArray(r.widgets)
    ? (() => {
        const seen = new Set<WidgetId>();
        const out: { id: WidgetId; on: boolean }[] = [];
        for (const w of r.widgets) {
          if (!w || typeof w !== "object") continue;
          const o = w as Record<string, unknown>;
          const id = o.id as WidgetId;
          if (!WIDGET_IDS.includes(id) || seen.has(id)) continue;
          seen.add(id);
          out.push({ id, on: o.on !== false });
        }
        for (const id of WIDGET_IDS) if (!seen.has(id)) out.push({ id, on: true });
        return out;
      })()
    : d.widgets;
  const wp = r.wallpaper as Record<string, unknown> | undefined;
  const wallpaper: Wallpaper = wp && wp.kind === "picture" && typeof wp.path === "string" && wp.path ? { kind: "picture", path: wp.path } : { kind: "gradient" };
  const autoHide: AutoHide = r.autoHide === "never" || r.autoHide === "always" || r.autoHide === "short" ? r.autoHide : d.autoHide;
  const sleep = typeof r.sleepMinutes === "number" ? Math.min(120, Math.max(5, Math.round(r.sleepMinutes))) : d.sleepMinutes;
  return {
    v: 1,
    pins: r.pins === undefined ? d.pins : pins,
    shortcuts,
    widgets,
    wallpaper,
    autoHide,
    restore: typeof r.restore === "boolean" ? r.restore : d.restore,
    sleepMinutes: sleep,
    reduceMotion: r.reduceMotion === true,
    light: r.light === "calm" || r.light === "off" || r.light === "lively" ? r.light : d.light,
    collapsedGroups: strings(r.collapsedGroups),
  };
}

const persists = typeof window !== "undefined" && currentWindow().kind === "main";

function load(): DesktopPrefs {
  if (typeof localStorage === "undefined") return defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return parsePrefs(JSON.parse(raw));
    const ui = localStorage.getItem(UI_KEY);
    return migrateFromUI(ui ? JSON.parse(ui) : null);
  } catch {
    return defaults();
  }
}

export const usePrefs = create<PrefsStore>((set) => ({
  ...load(),
  setPins: (pins) => set({ pins: [...new Set(pins)] }),
  togglePin: (app) => set((s) => ({ pins: s.pins.includes(app) ? s.pins.filter((p) => p !== app) : [...s.pins, app] })),
  setShortcuts: (shortcuts) => set({ shortcuts }),
  setWidgets: (widgets) => set({ widgets }),
  setWallpaper: (wallpaper) => set({ wallpaper }),
  setAutoHide: (autoHide) => set({ autoHide }),
  setRestore: (restore) => set({ restore }),
  setSleepMinutes: (m) => set({ sleepMinutes: Math.min(120, Math.max(5, Math.round(m))) }),
  setReduceMotion: (reduceMotion) => set({ reduceMotion }),
  setLight: (light) => set({ light }),
  toggleGroup: (id) => set((s) => ({ collapsedGroups: s.collapsedGroups.includes(id) ? s.collapsedGroups.filter((g) => g !== id) : [...s.collapsedGroups, id] })),
}));

let timer: ReturnType<typeof setTimeout> | undefined;
usePrefs.subscribe((s) => {
  if (!persists) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const p: DesktopPrefs = {
      v: 1,
      pins: s.pins,
      shortcuts: s.shortcuts,
      widgets: s.widgets,
      wallpaper: s.wallpaper,
      autoHide: s.autoHide,
      restore: s.restore,
      sleepMinutes: s.sleepMinutes,
      reduceMotion: s.reduceMotion,
      light: s.light,
      collapsedGroups: s.collapsedGroups,
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(p));
    } catch {
      /* storage unavailable */
    }
  }, 300);
});
