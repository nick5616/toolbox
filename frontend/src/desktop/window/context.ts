/**
 * The window a component runs in (Phase 28, SPEC §11.1). FROZEN in W0.
 *
 * Every desktop window and every OS tool/part window provides a
 * `WindowHandle`; tools read it with `useAppWindow()`. This module has no app
 * imports on purpose: `lib/shortcuts`, `lib/media` and `lib/commands` depend on
 * it, and the desktop store pushes the focused window here (`setKeyTarget`).
 */
import { createContext, useContext, useSyncExternalStore } from "react";
import type { AppId, WindowId, WindowMode } from "../types";

export interface AppWindowInfo {
  /** The desktop window id; "" in an OS window (pop-out tool or part window). */
  id: WindowId;
  app: AppId;
  focused: boolean;
  /** Not minimised, not asleep, not under a maximised/full-screen window, OS window not hidden. */
  visible: boolean;
  /** A drag or resize of this window is in progress. */
  resizing: boolean;
  mode: WindowMode;
  minimized: boolean;
  /** Content box size (CSS px); updates at most once per frame. */
  size: { w: number; h: number };
  /** The content root (for container-relative positioning). */
  root: HTMLElement | null;
}

export interface WindowHandle {
  readonly id: WindowId;
  /** The current snapshot (a new object only when something changed). */
  getInfo(): AppWindowInfo;
  /** Called on any change of the snapshot. Returns the unsubscribe. */
  subscribe(cb: () => void): () => void;
}

export const AppWindowContext = createContext<WindowHandle | null>(null);

const noSubscribe = (): (() => void) => () => undefined;
const noInfo = (): null => null;

/** The handle of the window this component is in (null outside any window: desktop widgets, the taskbar). */
export function useWindowHandle(): WindowHandle | null {
  return useContext(AppWindowContext);
}

/** Live info about the window this component is in, or null outside any window. */
export function useAppWindow(): AppWindowInfo | null {
  const h = useContext(AppWindowContext);
  return useSyncExternalStore(h ? h.subscribe : noSubscribe, h ? h.getInfo : noInfo, noInfo);
}

/** A mutable handle: the desktop frame and the OS-window provider own one each and `update` it. */
export class MutableWindowHandle implements WindowHandle {
  private info: AppWindowInfo;
  private subs = new Set<() => void>();

  constructor(init: AppWindowInfo) {
    this.info = init;
  }

  get id(): WindowId {
    return this.info.id;
  }

  getInfo = (): AppWindowInfo => this.info;

  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => {
      this.subs.delete(cb);
    };
  };

  /** Merges `p`; notifies only when a value changed. */
  update(p: Partial<AppWindowInfo>): void {
    let changed = false;
    for (const k of Object.keys(p) as (keyof AppWindowInfo)[]) {
      const v = p[k];
      const cur = this.info[k];
      if (k === "size") {
        const s = v as AppWindowInfo["size"];
        if (s.w !== this.info.size.w || s.h !== this.info.size.h) changed = true;
      } else if (v !== cur) {
        changed = true;
      }
    }
    if (!changed) return;
    this.info = { ...this.info, ...p };
    for (const cb of [...this.subs]) cb();
  }
}

// --- Key routing ---------------------------------------------------------

let desktopMounted = false;
let keyTarget: WindowId | null = null;

/** The desktop shell says it is mounted (keys are then routed by window). */
export function setDesktopMounted(on: boolean): void {
  desktopMounted = on;
  if (!on) keyTarget = null;
}

/** The desktop store pushes the focused window (null = the desktop itself). */
export function setKeyTarget(id: WindowId | null): void {
  keyTarget = id;
}

export function getKeyTarget(): WindowId | null {
  return keyTarget;
}

/**
 * Whether keyboard events should reach code in window `id` right now. Always
 * true outside a desktop (OS tool windows, tests) and for `""` (an OS window's
 * handle): only that window gets its keys anyway.
 */
export function windowAcceptsKeys(id: WindowId | null | undefined): boolean {
  if (!desktopMounted || !id) return true;
  return keyTarget === id;
}

/** For non-React code (paint's canvas input, drag helpers): a checker bound to one window. */
export function windowFocusChecker(id: WindowId | null | undefined): () => boolean {
  return () => windowAcceptsKeys(id);
}

/** SPEC §11.1's name for `windowAcceptsKeys`. */
export const isWindowFocused = windowAcceptsKeys;
