/**
 * The window shortcuts (Phase 28 §10), all `global`: they act on the focused
 * window whichever tool is in it. Mod+1…9 and Mod+K belong to the taskbar and
 * Start. The switcher is hold-and-tap, so it listens to key down and up itself
 * (and to `event.code`, since ⇧` is "~" on most layouts).
 */
import { useEffect } from "react";
import { isMac } from "@/lib/platform";
import { useShortcut } from "@/lib/shortcuts";
import { useSwitcher } from "./switcher/switcherStore";
import { currentRegion, focusRegion, type FocusRegion } from "./window/focus";
import { useSnapLayouts } from "./window/snapLayouts";
import { useDesktop } from "./store";
import type { WindowId, WindowState } from "./types";

const G = { global: true, allowInInputs: true } as const;

const focusedWindow = (): WindowState | null => {
  const s = useDesktop.getState();
  return s.focused ? (s.windows[s.focused] ?? null) : null;
};

export type VerticalAction = "maximize" | "restore" | "minimize" | null;

/** Mod+Alt+↑ / ↓ (§10): maximise / restore (from maximised) or minimise (from normal). */
export function verticalAction(w: Pick<WindowState, "mode" | "snap">, dir: "up" | "down"): VerticalAction {
  if (w.mode === "fullscreen") return null;
  if (dir === "up") return w.mode === "maximized" ? null : "maximize";
  if (w.mode === "maximized" || w.snap) return "restore";
  return "minimize";
}

/** The regions F6 cycles through that exist right now (the window only while one is focused). */
export function f6Regions(windowId: WindowId | null): FocusRegion[] {
  const out: FocusRegion[] = [];
  if (typeof document === "undefined") return out;
  if (document.querySelector('[data-region="taskbar"]')) out.push("taskbar");
  if (document.querySelector('[data-region="desktop"]')) out.push("desktop");
  if (windowId) out.push("window");
  return out;
}

/** The next region after `from` in `list` (wrapping), or the first when `from` isn't in it. */
export function nextRegion(list: FocusRegion[], from: FocusRegion | null, dir: 1 | -1): FocusRegion | null {
  if (list.length === 0) return null;
  const i = from ? list.indexOf(from) : -1;
  if (i < 0) return list[dir === 1 ? 0 : list.length - 1] ?? null;
  return list[(i + dir + list.length) % list.length] ?? null;
}

function moveRegion(dir: 1 | -1) {
  const id = useDesktop.getState().focused;
  const next = nextRegion(f6Regions(id), currentRegion(id), dir);
  if (next) focusRegion(next, id);
}

/** Hold Mod, tap ` to move, release Mod to go. Escape cancels. */
function useSwitcherKeys() {
  useEffect(() => {
    const modKey = isMac ? "Meta" : "Control";
    const down = (e: KeyboardEvent) => {
      const sw = useSwitcher.getState();
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (e.code === "Backquote" && mod && !e.altKey && (isMac ? !e.ctrlKey : !e.metaKey)) {
        e.preventDefault();
        if (e.repeat && !sw.open) return;
        sw.start(e.shiftKey ? -1 : 1);
        return;
      }
      if (!sw.open) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        sw.cancel();
      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        sw.step(1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        sw.step(-1);
      } else if (e.key === "Enter" || (sw.sticky && e.key === " ")) {
        e.preventDefault();
        sw.commit();
      }
    };
    const up = (e: KeyboardEvent) => {
      const sw = useSwitcher.getState();
      if (sw.open && !sw.sticky && e.key === modKey) sw.commit();
    };
    const blur = () => {
      const sw = useSwitcher.getState();
      if (sw.open && !sw.sticky) sw.cancel();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      useSwitcher.getState().cancel();
    };
  }, []);
}

/** Mod+Alt+Z by `event.code` (⌥Z types "Ω" on a Mac, so the key name can't match). */
function useLayoutsKey() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (e.code !== "KeyZ" || !mod || !e.altKey || e.shiftKey) return;
      const w = focusedWindow();
      if (!w || w.mode === "fullscreen") return;
      e.preventDefault();
      useSnapLayouts.getState().show(w.id, true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
}

export function useDesktopShortcuts(): void {
  useSwitcherKeys();
  useLayoutsKey();

  useShortcut("Mod+Shift+W", () => {
    const w = focusedWindow();
    if (w) useDesktop.getState().requestClose(w.id);
  }, G);
  useShortcut("Mod+M", () => {
    const w = focusedWindow();
    if (w) useDesktop.getState().minimize(w.id);
  }, G);
  useShortcut("Mod+Shift+M", () => useDesktop.getState().restoreLastMinimized(), G);
  useShortcut("Mod+Alt+ArrowUp", () => {
    const w = focusedWindow();
    if (!w) return;
    if (verticalAction(w, "up") === "maximize") useDesktop.getState().setMode(w.id, "maximized");
  }, G);
  useShortcut("Mod+Alt+ArrowDown", () => {
    const w = focusedWindow();
    if (!w) return;
    const a = verticalAction(w, "down");
    const d = useDesktop.getState();
    if (a === "restore") {
      // From maximised: back to what it was (normal or its snap); from a snap: out of it.
      if (w.mode === "normal") d.snap(w.id, null);
      else d.setMode(w.id, "normal");
    } else if (a === "minimize") d.minimize(w.id);
  }, G);
  useShortcut("Mod+Alt+ArrowLeft", () => {
    const w = focusedWindow();
    if (w) useDesktop.getState().snapStep(w.id, "left");
  }, G);
  useShortcut("Mod+Alt+ArrowRight", () => {
    const w = focusedWindow();
    if (w) useDesktop.getState().snapStep(w.id, "right");
  }, G);
  useShortcut("Mod+Shift+F", () => {
    const w = focusedWindow();
    if (w) useDesktop.getState().toggleFullscreen(w.id);
  }, G);
  useShortcut("Mod+Backslash", () => useDesktop.getState().showDesktop(), G);
  useShortcut("F6", () => moveRegion(1), G);
  useShortcut("Shift+F6", () => moveRegion(-1), G);
}
