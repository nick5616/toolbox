/**
 * The window session (Phase 28 §13): which windows are open, where, and the
 * last frame of every app. `localStorage["toolbox.desktop"]`, per workspace
 * (WebView storage is per workspace). Only the main window reads and writes
 * it. Preferences (pins, wallpaper, …) are `prefs.ts`' own key.
 *
 * Writes are debounced to 500 ms and never happen during a drag. Reads are
 * validated field by field and never throw: anything malformed falls back.
 */
import { currentWindow } from "@/lib/windows";
import { isApp, windowIdOf } from "./apps";
import { areaChanged, clampFrame, frameLimits, rescaleFrame, type Area } from "./placement";
import { usePrefs } from "./prefs";
import { useDesktop, type HydrateInput } from "./store";
import { SNAP_ZONES, type AppId, type Frame, type SnapZone, type WindowId, type WindowMode } from "./types";

export const SESSION_KEY = "toolbox.desktop";
const UI_KEY = "toolbox.ui";
export const PERSIST_DEBOUNCE_MS = 500;

export interface PersistedWindow {
  id: WindowId;
  app: AppId;
  mode: WindowMode;
  snap: SnapZone | null;
  minimized: boolean;
}

export interface DesktopPersisted {
  v: 1;
  /** Back → front. */
  open: PersistedWindow[];
  focused: WindowId | null;
  /** The last normal frame per app, with the full-screen preference. */
  frames: Record<AppId, Frame & { mode?: WindowMode }>;
  /** The desktop area when saved: frames are rescaled when it changed by more than 20 %. */
  area: Area;
}

const MODES: readonly WindowMode[] = ["normal", "maximized", "fullscreen"];

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseFrame(v: unknown): (Frame & { mode?: WindowMode }) | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!num(o.x) || !num(o.y) || !num(o.w) || !num(o.h) || o.w < 1 || o.h < 1) return null;
  const f: Frame & { mode?: WindowMode } = { x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), h: Math.round(o.h) };
  if (o.mode === "fullscreen" || o.mode === "maximized") f.mode = o.mode;
  return f;
}

/**
 * Validates a stored session. Unknown apps are dropped (`known` decides),
 * duplicates collapse, bad fields fall back. Null when there is nothing usable
 * (not an object, or a different version).
 */
export function parseSession(raw: unknown, known: (app: AppId) => boolean = (a) => isApp(a)): DesktopPersisted | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  const open: PersistedWindow[] = [];
  const seen = new Set<WindowId>();
  if (Array.isArray(r.open)) {
    for (const e of r.open) {
      if (!e || typeof e !== "object") continue;
      const o = e as Record<string, unknown>;
      if (typeof o.app !== "string" || !known(o.app)) continue;
      const id = windowIdOf(o.app);
      if (seen.has(id)) continue;
      seen.add(id);
      const mode = MODES.includes(o.mode as WindowMode) ? (o.mode as WindowMode) : "normal";
      const snap = typeof o.snap === "string" && (SNAP_ZONES as readonly string[]).includes(o.snap) ? (o.snap as SnapZone) : null;
      open.push({ id, app: o.app, mode, snap: mode === "normal" ? snap : null, minimized: o.minimized === true });
    }
  }
  const frames: DesktopPersisted["frames"] = {};
  if (r.frames && typeof r.frames === "object") {
    for (const [app, v] of Object.entries(r.frames as Record<string, unknown>)) {
      if (!known(app)) continue;
      const f = parseFrame(v);
      if (f) frames[app] = f;
    }
  }
  const a = r.area as Record<string, unknown> | undefined;
  const area: Area = a && num(a.w) && num(a.h) && a.w > 0 && a.h > 0 ? { w: a.w, h: a.h } : { w: 0, h: 0 };
  const focused = typeof r.focused === "string" && seen.has(r.focused) ? r.focused : null;
  return { v: 1, open, focused, frames, area };
}

/** The first run of the desktop: the old sidebar's current tool becomes the first window (SPEC §13). */
export function sessionFromUI(raw: unknown, known: (app: AppId) => boolean = (a) => isApp(a)): DesktopPersisted | null {
  if (!raw || typeof raw !== "object") return null;
  const view = (raw as Record<string, unknown>).view;
  if (typeof view !== "string" || !known(view)) return null;
  const id = windowIdOf(view);
  return { v: 1, open: [{ id, app: view, mode: "normal", snap: null, minimized: false }], focused: id, frames: {}, area: { w: 0, h: 0 } };
}

/** Reads the saved session (or the migration from `toolbox.ui`). Never throws. */
export function loadSession(known?: (app: AppId) => boolean): DesktopPersisted | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) return parseSession(JSON.parse(raw), known);
    const ui = localStorage.getItem(UI_KEY);
    return ui ? sessionFromUI(JSON.parse(ui), known) : null;
  } catch {
    return null;
  }
}

/** The state worth saving. */
export function snapshotSession(): DesktopPersisted {
  const s = useDesktop.getState();
  const frames: DesktopPersisted["frames"] = {};
  for (const [app, f] of Object.entries(s.lastFrames)) {
    const m = s.lastModes[app];
    frames[app] = m === "fullscreen" ? { ...f, mode: m } : { ...f };
  }
  const open: PersistedWindow[] = [];
  for (const id of s.order) {
    const w = s.windows[id];
    if (!w) continue;
    // A leased full screen ends with its tool: save the mode it will go back to.
    const mode = w.mode === "fullscreen" && w.leased ? w.leaseReturn : w.mode;
    open.push({ id, app: w.app, mode, snap: w.snap, minimized: w.minimized });
    // Keep the live frame too, so an app that is still open resumes where it was.
    frames[w.app] = { ...w.frame, ...(s.lastModes[w.app] === "fullscreen" && w.mode === "fullscreen" ? { mode: "fullscreen" as const } : {}) };
  }
  return { v: 1, open, focused: s.focused, frames, area: { ...s.area } };
}

/**
 * Turns a saved session into what the store takes: windows with frames
 * rescaled when the area changed a lot. Only the focused window stays awake.
 */
export function planRestore(p: DesktopPersisted, area: Area, top = 0): Omit<HydrateInput, "focused"> {
  const rescale = p.area.w > 0 && areaChanged(p.area, area);
  const fit = (app: AppId, f: Frame): Frame => {
    const g = rescale ? rescaleFrame(f, p.area, area) : f;
    return clampFrame(g, area, frameLimits(app, top));
  };
  const lastFrames: Record<AppId, Frame> = {};
  const lastModes: Record<AppId, WindowMode> = {};
  for (const [app, f] of Object.entries(p.frames)) {
    lastFrames[app] = fit(app, f);
    if (f.mode === "fullscreen") lastModes[app] = "fullscreen";
  }
  const windows = p.open.map((w) => ({
    id: w.id,
    app: w.app,
    frame: lastFrames[w.app] ?? fit(w.app, { x: 60, y: 40, w: 1000, h: 700 }),
    mode: w.mode,
    snap: w.snap,
    minimized: w.minimized,
    awake: w.id === p.focused,
  }));
  return { windows, lastFrames, lastModes };
}

/** Restores the saved session into the store (the desktop must have been measured). False when there was nothing to restore. */
export function restoreSession(p: DesktopPersisted | null, top = 0): boolean {
  if (!p) return false;
  const d = useDesktop.getState();
  const plan = planRestore(p, d.area, top);
  d.hydrate({ ...plan, focused: p.focused });
  return true;
}

// --- Writing ---------------------------------------------------------------

export function saveSession(storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(SESSION_KEY, JSON.stringify(snapshotSession()));
  } catch {
    /* storage unavailable or full: the next change tries again */
  }
}

/**
 * Starts debounced saving (main window only). Returns the stop function; the
 * last state is written when it stops so a quit never loses a move.
 */
export function startPersistence(): () => void {
  if (typeof window === "undefined" || currentWindow().kind !== "main") return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    if (useDesktop.getState().interacting) {
      timer = setTimeout(fire, PERSIST_DEBOUNCE_MS);
      return;
    }
    timer = undefined;
    saveSession();
  };
  const unsub = useDesktop.subscribe((s, p) => {
    if (s.windows === p.windows && s.order === p.order && s.focused === p.focused && s.lastFrames === p.lastFrames && s.lastModes === p.lastModes) return;
    clearTimeout(timer);
    timer = setTimeout(fire, PERSIST_DEBOUNCE_MS);
  });
  const flush = () => {
    if (timer !== undefined && !useDesktop.getState().interacting) {
      clearTimeout(timer);
      timer = undefined;
      saveSession();
    }
  };
  window.addEventListener("pagehide", flush);
  return () => {
    window.removeEventListener("pagehide", flush);
    unsub();
    flush();
    clearTimeout(timer);
  };
}

/** Whether the user wants the session reopened (Settings → Desktop). */
export function wantsRestore(): boolean {
  return usePrefs.getState().restore;
}
