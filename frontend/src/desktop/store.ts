/**
 * The window manager store (Phase 28, SPEC §4.2; one app at a time since §24).
 *
 * §24 (2026-12-14): no free-floating windows. Home (`focused === null`) shows
 * every app; opening one shows it alone, filling the desktop area above the
 * taskbar. The other open apps stay open in the background (minimised: hidden,
 * and they sleep on the usual timer); the taskbar and Mod+` switch between
 * them. Frames, snapping and maximise are kept in the state for compatibility
 * but no longer place anything.
 *
 * Original W0 notes (Phase 28, SPEC §4.2). W0: open/focus/minimise/
 * restore/maximise/full screen/snap/close/order/sleep basics. W1 adds the sleep
 * policy, persistence and session restore (`persist.ts`, `sleep.ts`) and may
 * extend actions; the action names and semantics below are the contract.
 *
 * Consumers select narrowly (`useWindow(id)`, `useOrder()`, `useFocused()`);
 * nothing subscribes to the whole state. A drag in progress is not in here.
 */
import { create } from "zustand";
import { toast } from "@/components/toast";
import { toAppError } from "@/lib/errors";
import { isMac } from "@/lib/platform";
import { popOutToolFlushed, runBeforeLeave } from "@/lib/popout";
import { appMeta, isApp, windowIdOf } from "./apps";
import { noteOpenFrom, noteRestored, playClose } from "./motion";
import { areaTooSmall, clampFrame, frameLimits, MAC_STRIP, placeNew, type Area } from "./placement";
import type { AppId, DesktopState, Frame, OpenFrom, SnapZone, WindowDoc, WindowId, WindowMode, WindowState } from "./types";
import { setKeyTarget } from "./window/context";
import { focusRegion, forgetFocus } from "./window/focus";
import { parkForSleep } from "./window/sleepPark";

/** Apps that reopen full screen when their last session was (SPEC §11.5). */
export const FULLSCREEN_APPS: ReadonlySet<AppId> = new Set(["paint", "foundry"]);

/** The macOS drag strip's height (0 elsewhere): windows can't go above it. */
export const macTop = (): number => (isMac ? MAC_STRIP : 0);

/** One window of a restored session (`persist.ts`). */
export interface HydrateWindow {
  id: WindowId;
  app: AppId;
  frame: Frame;
  mode: WindowMode;
  snap: SnapZone | null;
  minimized: boolean;
  awake: boolean;
}

export interface HydrateInput {
  /** Back → front. */
  windows: HydrateWindow[];
  focused: WindowId | null;
  lastFrames: Record<AppId, Frame>;
  lastModes: Record<AppId, WindowMode>;
}

export interface OpenOptions {
  /** Focus the window (default true). */
  focus?: boolean;
  /** Force a mode for a new window. */
  mode?: WindowMode;
  /** Start asleep (session restore). */
  asleep?: boolean;
  /** A frame to use instead of the placement (session restore). */
  frame?: Frame;
  /** The launcher's rect (viewport coordinates), for the open animation. */
  from?: OpenFrom;
}

export interface DesktopStore extends DesktopState {
  /** The desktop area (the shell minus the taskbar). */
  area: Area;
  /** The whole shell (full-screen windows cover it). */
  screen: Area;
  /** The window being dragged or resized (shields content, pauses heavy work). */
  interacting: WindowId | null;
  /** The last normal frame used per app (kept after close; persisted by W1). */
  lastFrames: Record<AppId, Frame>;
  /** The mode each app was last in when it closed (Paint+ and Foundry reopen full screen). */
  lastModes: Record<AppId, WindowMode>;
  /** A close waiting for the user's confirmation (a keep-awake holds the window, §14). */
  closeRequest: WindowId | null;

  setArea: (area: Area, screen: Area) => void;
  /** Opens (or restores and focuses) the window of `app`. Returns its id, or null for an unknown app. */
  open: (app: AppId, o?: OpenOptions) => WindowId | null;
  focus: (id: WindowId) => void;
  /** Focuses the desktop itself (no window). */
  focusDesktop: () => void;
  minimize: (id: WindowId) => void;
  restore: (id: WindowId) => void;
  toggleMaximize: (id: WindowId) => void;
  setMode: (id: WindowId, mode: WindowMode, o?: { leased?: boolean }) => void;
  /** Ends a lease: back to the mode the window had before it. */
  endLease: (id: WindowId) => void;
  snap: (id: WindowId, zone: SnapZone | null) => void;
  /** The end of a drag or resize: a normal, unsnapped frame. */
  commitFrame: (id: WindowId, frame: Frame) => void;
  /** Shows another member of the window's family. */
  setApp: (id: WindowId, app: AppId) => void;
  setDoc: (id: WindowId, doc: WindowDoc | null) => void;
  /** `reason` null releases the hold. */
  holdAwake: (id: WindowId, key: string, reason: string | null) => void;
  setInteracting: (id: WindowId | null) => void;
  /** Flushes, then removes the window. False when a flush failed (the window stays). */
  close: (id: WindowId) => Promise<boolean>;
  /** Flushes, then unmounts the window's tree (it keeps its frame). False when it stays awake. */
  sleep: (id: WindowId) => Promise<boolean>;
  wake: (id: WindowId) => void;
  /** Minimises every window (remembering them); the next call brings them back. */
  showDesktop: () => void;
  /** Window ids, most recently focused first (the switcher's order). */
  mru: () => WindowId[];
  /** Focuses the next (`1`) or previous (`-1`) window in `mru()` order. */
  cycle: (dir: 1 | -1) => void;
  /** Close, asking first when the tool holds the window awake (the reason is named). */
  requestClose: (id: WindowId) => void;
  cancelCloseRequest: () => void;
  /** Restores the window that was minimised last (Mod+Shift+M). */
  restoreLastMinimized: () => void;
  /** Mod+Alt+Left/Right: the half, then the thirds, then back to normal (SPEC §10). */
  snapStep: (id: WindowId, side: "left" | "right") => void;
  /** Full screen on or off (Mod+Shift+F); it goes back to the mode it came from. */
  toggleFullscreen: (id: WindowId) => void;
  /** Replaces every window with a restored session (`persist.ts`). */
  hydrate: (input: HydrateInput) => void;
  /** Moves the window into its own OS window (flush, pop out, remove). */
  popOut: (id: WindowId) => Promise<void>;
}

const now = () => Date.now();

/** The mode to remember for an app: a leased full screen is the mode it will go back to. */
const lastModeOf = (w: WindowState): WindowMode => (w.mode === "fullscreen" && w.leased ? w.leaseReturn : w.mode);

const toFront = (order: WindowId[], id: WindowId): WindowId[] => [...order.filter((x) => x !== id), id];

/** §24: only one app shows at a time. Every window except `keep` is minimised (hidden), keeping when it was. */
function hideOthers(windows: Record<WindowId, WindowState>, keep: WindowId | null, t: number): Record<WindowId, WindowState> {
  let out: Record<WindowId, WindowState> | null = null;
  for (const [k, w] of Object.entries(windows)) {
    if (k === keep || w.minimized) continue;
    out ??= { ...windows };
    out[k] = { ...w, minimized: true, minimizedAt: t };
  }
  return out ?? windows;
}

/** §24: an app shows as a page filling the desktop area (full screen only when the tool asks). */
const pageMode = (mode: WindowMode | undefined): WindowMode => (mode === "fullscreen" ? "fullscreen" : "maximized");

export const useDesktop = create<DesktopStore>((set, get) => {
  const patch = (id: WindowId, p: Partial<WindowState>) =>
    set((s) => {
      const w = s.windows[id];
      if (!w) return s;
      return { windows: { ...s.windows, [id]: { ...w, ...p } } };
    });

  return {
    windows: {},
    order: [],
    focused: null,
    seq: 0,
    showingDesktop: null,
    area: { w: 1280, h: 760 },
    screen: { w: 1280, h: 804 },
    interacting: null,
    lastFrames: {},
    lastModes: {},
    closeRequest: null,

    setArea: (area, screen) => {
      const s = get();
      if (s.area.w === area.w && s.area.h === area.h && s.screen.w === screen.w && s.screen.h === screen.h) return;
      // Normal windows are re-clamped; maximised/snapped/full screen follow the area by construction.
      // An area smaller than an app's minimum maximises its window (§14); its normal frame is kept.
      const top = macTop();
      const windows: Record<WindowId, WindowState> = {};
      for (const [k, w] of Object.entries(s.windows)) {
        const frame = clampFrame(w.frame, area, frameLimits(w.app, top));
        const squeeze = w.mode === "normal" && !w.snap && areaTooSmall(w.app, area, top);
        windows[k] = { ...w, frame, mode: squeeze ? "maximized" : w.mode };
      }
      set({ area, screen, windows });
    },

    open: (app, o = {}) => {
      if (!isApp(app)) return null;
      const id = windowIdOf(app);
      const s = get();
      const focus = o.focus ?? true;
      const existing = s.windows[id];
      if (!existing) noteOpenFrom(id, o.from);
      if (existing) {
        const seq = focus ? s.seq + 1 : s.seq;
        const others = focus ? hideOthers(s.windows, id, now()) : s.windows;
        set({
          windows: {
            ...others,
            [id]: {
              ...existing,
              app,
              minimized: focus ? false : existing.minimized,
              awake: o.asleep ? existing.awake : true,
              asleepAt: o.asleep ? existing.asleepAt : 0,
              minimizedAt: focus ? 0 : existing.minimizedAt,
              focusSeq: focus ? seq : existing.focusSeq,
            },
          },
          order: focus ? toFront(s.order, id) : s.order,
          focused: focus ? id : s.focused,
          seq,
          showingDesktop: null,
        });
        return id;
      }
      const placed = placeNew(app, s.area, s.order.length, o.frame ?? s.lastFrames[app], macTop());
      const reopenFull = FULLSCREEN_APPS.has(app) && s.lastModes[app] === "fullscreen";
      const seq = s.seq + 1;
      const w: WindowState = {
        id,
        app,
        frame: placed.frame,
        mode: pageMode(o.mode ?? (reopenFull ? "fullscreen" : placed.mode)),
        snap: null,
        minimized: !focus,
        awake: !o.asleep,
        leased: false,
        leaseReturn: "normal",
        focusSeq: focus ? seq : 0,
        doc: null,
        openedAt: now(),
        minimizedAt: focus ? 0 : now(),
        asleepAt: o.asleep ? now() : 0,
        keepAwake: {},
      };
      set({
        windows: { ...(focus ? hideOthers(s.windows, id, now()) : s.windows), [id]: w },
        order: focus ? [...s.order, id] : [id, ...s.order],
        focused: focus ? id : s.focused,
        seq,
        showingDesktop: null,
      });
      return id;
    },

    focus: (id) => {
      const s = get();
      const w = s.windows[id];
      if (!w) return;
      if (s.focused === id && !w.minimized && w.awake && s.order[s.order.length - 1] === id) return;
      const seq = s.seq + 1;
      set({
        windows: { ...hideOthers(s.windows, id, now()), [id]: { ...w, minimized: false, minimizedAt: 0, awake: true, asleepAt: 0, focusSeq: seq } },
        order: toFront(s.order, id),
        focused: id,
        seq,
        showingDesktop: null,
      });
    },

    focusDesktop: () => {
      const s = get();
      const windows = hideOthers(s.windows, null, now());
      if (s.focused !== null || windows !== s.windows) set({ windows, focused: null, showingDesktop: null });
    },

    minimize: (id) => {
      const s = get();
      const w = s.windows[id];
      if (!w || w.minimized) return;
      const windows = { ...s.windows, [id]: { ...w, minimized: true, minimizedAt: now() } };
      // §24: hiding the app on screen goes Home.
      set({ windows, focused: s.focused === id ? null : s.focused });
    },

    restore: (id) => get().focus(id),

    // §24: apps always fill the desktop area; nothing to maximise or restore.
    toggleMaximize: () => {},

    setMode: (id, mode, o = {}) => {
      const w = get().windows[id];
      if (!w) return;
      if (o.leased) {
        if (w.mode === "fullscreen" && !w.leased) return; // already full screen by choice: nothing to give back
        patch(id, { mode: pageMode(mode), leased: true, leaseReturn: pageMode(w.leased ? w.leaseReturn : w.mode) });
      } else {
        patch(id, { mode: pageMode(mode), leased: false });
      }
    },

    endLease: (id) => {
      const w = get().windows[id];
      if (!w || !w.leased) return;
      patch(id, { mode: pageMode(w.leaseReturn), leased: false });
    },

    // §24: no snapping; apps fill the desktop area.
    snap: () => {},

    commitFrame: (id, frame) => {
      const s = get();
      const w = s.windows[id];
      if (!w) return;
      const f = clampFrame(frame, s.area, frameLimits(w.app, macTop()));
      set({
        windows: { ...s.windows, [id]: { ...w, frame: f } },
        lastFrames: { ...s.lastFrames, [w.app]: f },
      });
    },

    setApp: (id, app) => {
      const w = get().windows[id];
      if (!w || w.app === app || windowIdOf(app) !== id) return;
      patch(id, { app, doc: null });
    },

    setDoc: (id, doc) => {
      const w = get().windows[id];
      if (!w) return;
      if (w.doc === doc || (w.doc && doc && w.doc.name === doc.name && w.doc.dirty === doc.dirty)) return;
      patch(id, { doc });
    },

    holdAwake: (id, key, reason) => {
      const w = get().windows[id];
      if (!w) return;
      const cur = w.keepAwake[key];
      if (reason === null) {
        if (cur === undefined) return;
        const rest = { ...w.keepAwake };
        delete rest[key];
        patch(id, { keepAwake: rest });
      } else if (cur !== reason) {
        patch(id, { keepAwake: { ...w.keepAwake, [key]: reason } });
      }
    },

    setInteracting: (interacting) => {
      if (get().interacting !== interacting) set({ interacting });
    },

    close: async (id) => {
      const w = get().windows[id];
      if (!w) return true;
      if (w.awake) {
        try {
          await runBeforeLeave(w.app);
        } catch (e) {
          toast({ tone: "danger", title: `Couldn't close ${appMeta(w.app)?.name ?? w.app}`, description: toAppError(e).message });
          return false;
        }
      }
      if (w.awake && !w.minimized) await playClose(id);
      const s = get();
      const cur = s.windows[id];
      if (!cur) return true;
      const windows = { ...s.windows };
      delete windows[id];
      const order = s.order.filter((x) => x !== id);
      // §24: closing the app on screen goes Home.
      const focused = s.focused === id ? null : s.focused;
      set({
        windows,
        order,
        focused,
        closeRequest: s.closeRequest === id ? null : s.closeRequest,
        lastFrames: { ...s.lastFrames, [cur.app]: cur.frame },
        lastModes: { ...s.lastModes, [cur.app]: lastModeOf(cur) },
        showingDesktop: s.showingDesktop ? { restore: s.showingDesktop.restore.filter((x) => x !== id) } : null,
      });
      forgetFocus(id);
      // Focus is never lost: the next window takes it (its frame restores DOM focus), else the taskbar.
      if (focused === null && typeof queueMicrotask === "function") queueMicrotask(() => focusRegion("taskbar"));
      return true;
    },

    requestClose: (id) => {
      const w = get().windows[id];
      if (!w) return;
      if (Object.keys(w.keepAwake).length > 0) set({ closeRequest: id });
      else void get().close(id);
    },

    cancelCloseRequest: () => {
      if (get().closeRequest !== null) set({ closeRequest: null });
    },

    sleep: async (id) => {
      const w = get().windows[id];
      if (!w || !w.awake) return !!w;
      if (Object.keys(w.keepAwake).length > 0) return false;
      try {
        await runBeforeLeave(w.app);
      } catch {
        return false;
      }
      await parkForSleep(w.app);
      const cur = get().windows[id];
      if (!cur || Object.keys(cur.keepAwake).length > 0) return false;
      const s = get();
      const windows = { ...s.windows, [id]: { ...cur, awake: false, asleepAt: now(), doc: cur.doc } };
      const onScreen = s.focused === id;
      if (onScreen) windows[id] = { ...(windows[id] as WindowState), minimized: true, minimizedAt: now() };
      set({ windows, focused: onScreen ? null : s.focused });
      return true;
    },

    wake: (id) => {
      const w = get().windows[id];
      if (!w || w.awake) return;
      patch(id, { awake: true, asleepAt: 0 });
    },

    // §24: Home, and back to the app you left (Mod+D, the taskbar's Home button).
    showDesktop: () => {
      const s = get();
      if (s.focused === null) {
        const back = s.showingDesktop?.restore[0] ?? s.mru()[0];
        if (back && s.windows[back]) get().focus(back);
        return;
      }
      const from = s.focused;
      get().focusDesktop();
      set({ showingDesktop: { restore: [from] } });
    },

    mru: () => {
      const s = get();
      return [...s.order].sort((a, b) => (s.windows[b]?.focusSeq ?? 0) - (s.windows[a]?.focusSeq ?? 0));
    },

    cycle: (dir) => {
      const s = get();
      const ids = s.mru();
      if (ids.length === 0) return;
      const cur = s.focused ? ids.indexOf(s.focused) : -1;
      const next = ids[cur < 0 ? (dir === 1 ? 0 : ids.length - 1) : (cur + dir + ids.length) % ids.length];
      if (next) get().focus(next);
    },

    restoreLastMinimized: () => {
      const s = get();
      let best: WindowState | null = null;
      for (const w of Object.values(s.windows)) if (w.minimized && (!best || w.minimizedAt > best.minimizedAt)) best = w;
      if (best) get().focus(best.id);
    },

    // §24: no snapping; apps fill the desktop area.
    snapStep: () => {},

    toggleFullscreen: (id) => {
      const w = get().windows[id];
      if (!w) return;
      if (w.mode === "fullscreen") {
        patch(id, { mode: "maximized", leased: false });
        return;
      }
      patch(id, { mode: "fullscreen", leased: false, leaseReturn: "maximized" });
    },

    hydrate: (input) => {
      const s = get();
      const t = now();
      const windows: Record<WindowId, WindowState> = {};
      const order: WindowId[] = [];
      input.windows.forEach((h, i) => {
        if (windows[h.id]) return;
        order.push(h.id);
        windows[h.id] = {
          id: h.id,
          app: h.app,
          frame: h.frame,
          mode: pageMode(h.mode),
          snap: null,
          minimized: h.id !== input.focused || h.minimized,
          awake: h.awake,
          leased: false,
          leaseReturn: "normal",
          focusSeq: i + 1,
          doc: null,
          openedAt: t,
          minimizedAt: h.id !== input.focused || h.minimized ? t : 0,
          asleepAt: h.awake ? 0 : t,
          keepAwake: {},
        };
      });
      noteRestored(order);
      const focused = input.focused && windows[input.focused] && !windows[input.focused]?.minimized ? input.focused : null;
      let seq = order.length;
      if (focused) {
        const f = windows[focused];
        if (f) windows[focused] = { ...f, focusSeq: ++seq };
      }
      set({
        windows,
        order,
        focused,
        seq,
        showingDesktop: null,
        closeRequest: null,
        lastFrames: { ...s.lastFrames, ...input.lastFrames },
        lastModes: { ...s.lastModes, ...input.lastModes },
      });
    },

    popOut: async (id) => {
      const w = get().windows[id];
      if (!w) return;
      await popOutToolFlushed(w.app, appMeta(w.app)?.name ?? w.app);
      const s = get();
      if (!s.windows[id]) return;
      const windows = { ...s.windows };
      delete windows[id];
      const order = s.order.filter((x) => x !== id);
      set({
        windows,
        order,
        focused: s.focused === id ? null : s.focused,
        lastFrames: { ...s.lastFrames, [w.app]: w.frame },
        lastModes: { ...s.lastModes, [w.app]: lastModeOf(w) },
      });
    },
  };
});

// Keys follow the focused window.
useDesktop.subscribe((s, prev) => {
  if (s.focused !== prev.focused) setKeyTarget(s.focused);
});

/** One window's state (stable until that window changes). */
export function useWindow(id: WindowId): WindowState | undefined {
  return useDesktop((s) => s.windows[id]);
}

/** Back-to-front window ids. */
export function useOrder(): WindowId[] {
  return useDesktop((s) => s.order);
}

export function useFocused(): WindowId | null {
  return useDesktop((s) => s.focused);
}

/** The z-index of a window (base 100 + its index in `order`). */
export const WINDOW_Z_BASE = 100;

/**
 * Whether the window's pixels can be seen: not minimised, awake, and no
 * maximised or full-screen window above it.
 */
export function isWindowVisible(s: Pick<DesktopState, "windows" | "order">, id: WindowId): boolean {
  const w = s.windows[id];
  if (!w || w.minimized || !w.awake) return false;
  const i = s.order.indexOf(id);
  for (let j = i + 1; j < s.order.length; j++) {
    const k = s.order[j];
    const above = k === undefined ? undefined : s.windows[k];
    if (above && !above.minimized && above.awake && (above.mode === "maximized" || above.mode === "fullscreen")) return false;
  }
  return true;
}

/** The app shown in the focused window (null = the desktop). */
export function focusedApp(): AppId | null {
  const s = useDesktop.getState();
  return s.focused ? (s.windows[s.focused]?.app ?? null) : null;
}

if (import.meta.env.DEV && typeof window !== "undefined") (window as unknown as { __desk?: typeof useDesktop }).__desk = useDesktop;
