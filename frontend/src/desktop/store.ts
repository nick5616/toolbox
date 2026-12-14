/**
 * The window manager store (Phase 28, SPEC §4.2). W0: open/focus/minimise/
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
import { popOutToolFlushed, runBeforeLeave } from "@/lib/popout";
import { appMeta, isApp, windowIdOf } from "./apps";
import { clampFrame, placeNew, type Area } from "./placement";
import type { AppId, DesktopState, Frame, SnapZone, WindowDoc, WindowId, WindowMode, WindowState } from "./types";
import { setKeyTarget } from "./window/context";

export interface OpenOptions {
  /** Focus the window (default true). */
  focus?: boolean;
  /** Force a mode for a new window. */
  mode?: WindowMode;
  /** Start asleep (session restore). */
  asleep?: boolean;
  /** A frame to use instead of the placement (session restore). */
  frame?: Frame;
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
  /** Moves the window into its own OS window (flush, pop out, remove). */
  popOut: (id: WindowId) => Promise<void>;
}

const now = () => Date.now();

function topVisible(windows: Record<WindowId, WindowState>, order: WindowId[], except?: WindowId): WindowId | null {
  for (let i = order.length - 1; i >= 0; i--) {
    const k = order[i];
    if (k === undefined || k === except) continue;
    const w = windows[k];
    if (w && !w.minimized) return k;
  }
  return null;
}

const toFront = (order: WindowId[], id: WindowId): WindowId[] => [...order.filter((x) => x !== id), id];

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

    setArea: (area, screen) => {
      const s = get();
      if (s.area.w === area.w && s.area.h === area.h && s.screen.w === screen.w && s.screen.h === screen.h) return;
      // Normal windows are re-clamped; maximised/snapped/full screen follow the area by construction.
      const windows: Record<WindowId, WindowState> = {};
      for (const [k, w] of Object.entries(s.windows)) windows[k] = { ...w, frame: clampFrame(w.frame, area) };
      set({ area, screen, windows });
    },

    open: (app, o = {}) => {
      if (!isApp(app)) return null;
      const id = windowIdOf(app);
      const s = get();
      const focus = o.focus ?? true;
      const existing = s.windows[id];
      if (existing) {
        const seq = focus ? s.seq + 1 : s.seq;
        set({
          windows: {
            ...s.windows,
            [id]: { ...existing, app, minimized: false, awake: o.asleep ? existing.awake : true, asleepAt: o.asleep ? existing.asleepAt : 0, minimizedAt: 0, focusSeq: focus ? seq : existing.focusSeq },
          },
          order: focus ? toFront(s.order, id) : s.order,
          focused: focus ? id : s.focused,
          seq,
          showingDesktop: null,
        });
        return id;
      }
      const placed = placeNew(app, s.area, s.order.length, o.frame ?? s.lastFrames[app]);
      const seq = s.seq + 1;
      const w: WindowState = {
        id,
        app,
        frame: placed.frame,
        mode: o.mode ?? placed.mode,
        snap: null,
        minimized: false,
        awake: !o.asleep,
        leased: false,
        leaseReturn: "normal",
        focusSeq: focus ? seq : 0,
        doc: null,
        openedAt: now(),
        minimizedAt: 0,
        asleepAt: o.asleep ? now() : 0,
        keepAwake: {},
      };
      set({
        windows: { ...s.windows, [id]: w },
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
        windows: { ...s.windows, [id]: { ...w, minimized: false, minimizedAt: 0, awake: true, asleepAt: 0, focusSeq: seq } },
        order: toFront(s.order, id),
        focused: id,
        seq,
        showingDesktop: null,
      });
    },

    focusDesktop: () => {
      if (get().focused !== null) set({ focused: null });
    },

    minimize: (id) => {
      const s = get();
      const w = s.windows[id];
      if (!w || w.minimized) return;
      const windows = { ...s.windows, [id]: { ...w, minimized: true, minimizedAt: now() } };
      set({ windows, focused: s.focused === id ? topVisible(windows, s.order, id) : s.focused });
    },

    restore: (id) => get().focus(id),

    toggleMaximize: (id) => {
      const w = get().windows[id];
      if (!w) return;
      patch(id, { mode: w.mode === "maximized" ? "normal" : "maximized", leased: false });
    },

    setMode: (id, mode, o = {}) => {
      const w = get().windows[id];
      if (!w) return;
      if (o.leased) {
        if (w.mode === "fullscreen" && !w.leased) return; // already full screen by choice: nothing to give back
        patch(id, { mode, leased: true, leaseReturn: w.leased ? w.leaseReturn : w.mode });
      } else {
        patch(id, { mode, leased: false });
      }
    },

    endLease: (id) => {
      const w = get().windows[id];
      if (!w || !w.leased) return;
      patch(id, { mode: w.leaseReturn, leased: false });
    },

    snap: (id, zone) => {
      const w = get().windows[id];
      if (!w) return;
      patch(id, { snap: zone, mode: "normal", leased: false });
    },

    commitFrame: (id, frame) => {
      const s = get();
      const w = s.windows[id];
      if (!w) return;
      const f = clampFrame(frame, s.area);
      set({
        windows: { ...s.windows, [id]: { ...w, frame: f, snap: null, mode: "normal", leased: false } },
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
      const s = get();
      const cur = s.windows[id];
      if (!cur) return true;
      const windows = { ...s.windows };
      delete windows[id];
      const order = s.order.filter((x) => x !== id);
      set({
        windows,
        order,
        focused: s.focused === id ? topVisible(windows, order) : s.focused,
        lastFrames: { ...s.lastFrames, [cur.app]: cur.frame },
        showingDesktop: s.showingDesktop ? { restore: s.showingDesktop.restore.filter((x) => x !== id) } : null,
      });
      return true;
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
      const cur = get().windows[id];
      if (!cur || Object.keys(cur.keepAwake).length > 0) return false;
      const s = get();
      const windows = { ...s.windows, [id]: { ...cur, awake: false, asleepAt: now(), doc: cur.doc } };
      set({ windows, focused: s.focused === id ? topVisible(windows, s.order, id) : s.focused });
      return true;
    },

    wake: (id) => {
      const w = get().windows[id];
      if (!w || w.awake) return;
      patch(id, { awake: true, asleepAt: 0 });
    },

    showDesktop: () => {
      const s = get();
      if (s.showingDesktop) {
        const windows = { ...s.windows };
        for (const k of s.showingDesktop.restore) {
          const w = windows[k];
          if (w) windows[k] = { ...w, minimized: false, minimizedAt: 0 };
        }
        set({ windows, showingDesktop: null, focused: topVisible(windows, s.order) });
        return;
      }
      const restore = s.order.filter((k) => s.windows[k] && !s.windows[k]?.minimized);
      const windows = { ...s.windows };
      const t = now();
      for (const k of restore) {
        const w = windows[k];
        if (w) windows[k] = { ...w, minimized: true, minimizedAt: t };
      }
      set({ windows, showingDesktop: { restore }, focused: null });
    },

    mru: () => {
      const s = get();
      return [...s.order].sort((a, b) => (s.windows[b]?.focusSeq ?? 0) - (s.windows[a]?.focusSeq ?? 0));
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
      set({ windows, order, focused: s.focused === id ? topVisible(windows, order) : s.focused, lastFrames: { ...s.lastFrames, [w.app]: w.frame } });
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
