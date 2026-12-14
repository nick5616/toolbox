/**
 * What the taskbar does (Phase 28 §6.1), shared by its buttons and by
 * Mod+1…9: Windows' semantics (open, focus, or minimise when already focused).
 */
import { useMemo } from "react";
import { focusWindow } from "@/lib/windows";
import { useModules } from "@/state/modules";
import { waitingCells, usePipelines } from "@/state/pipelines";
import { useWindows } from "@/state/windows";
import { isApp } from "../apps";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { buttonState, clickAction, taskbarItems, type TaskbarItem } from "./model";

/** The taskbar's buttons, in order (pinned, then running, then OS-window-only). */
export function useTaskbarItems(): TaskbarItem[] {
  const pins = usePrefs((s) => s.pins);
  const windows = useDesktop((s) => s.windows);
  const os = useWindows((s) => s.open);
  const byId = useModules((s) => s.byId);
  return useMemo(() => taskbarItems(pins, windows, os, (a) => isApp(a, byId)), [pins, windows, os, byId]);
}

/** The same list for non-React code (shortcuts). */
export function currentTaskbarItems(): TaskbarItem[] {
  return taskbarItems(usePrefs.getState().pins, useDesktop.getState().windows, useWindows.getState().open);
}

/** Click semantics: not running → open; running, not focused → focus; focused → minimise. */
export function activateItem(item: TaskbarItem): void {
  const d = useDesktop.getState();
  const state = buttonState(d.windows[item.id], d.focused === item.id, !!item.popped);
  const action = clickAction(item, state);
  if (action === "focus-os") {
    if (item.popped) void focusWindow(item.popped);
    return;
  }
  if (action === "minimize") {
    d.minimize(item.id);
    return;
  }
  // Pipelines with steps waiting for you opens on what's waiting.
  if (item.app === "pipelines" && waitingCells(usePipelines.getState().runs).length > 0) usePipelines.getState().setTab("needs");
  // The window grows out of its button (§4.6).
  if (action === "open") {
    const btn = typeof document === "undefined" ? null : document.querySelector(`[data-taskbar-app="${CSS.escape(item.id)}"]`);
    const r = btn?.getBoundingClientRect();
    d.open(item.app, r ? { from: { x: r.x, y: r.y, w: r.width, h: r.height } } : {});
  }
  else d.focus(item.id);
}
