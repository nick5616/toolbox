/**
 * Desktop-wide effects (Phase 28): the main OS window's title, the sleep
 * policy, session persistence and restore, and the window shortcuts.
 */
import { useEffect } from "react";
import { DesktopService } from "@/lib/api";
import { useModules } from "@/state/modules";
import { appMeta } from "./apps";
import { loadSession, restoreSession, startPersistence, wantsRestore } from "./persist";
import { startSleepPolicy } from "./sleep";
import { macTop, useDesktop } from "./store";
import { useDesktopShortcuts } from "./useDesktopShortcuts";

/** The main OS window's title follows the focused app (Windows' Alt+Tab names it), at most every 250 ms. */
function useMainTitle() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = "";
    const apply = () => {
      const s = useDesktop.getState();
      const app = s.focused ? s.windows[s.focused]?.app : undefined;
      const name = app ? appMeta(app, useModules.getState().byId)?.name : undefined;
      const title = name ? `${name} — Toolbox` : "Toolbox";
      if (title === last) return;
      last = title;
      document.title = title;
      void DesktopService.SetMainTitle(name ?? "").catch(() => undefined);
    };
    const unsub = useDesktop.subscribe((s, p) => {
      if (s.focused === p.focused && s.windows === p.windows) return;
      clearTimeout(timer);
      timer = setTimeout(apply, 250);
    });
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);
}

/**
 * Reopens the saved windows once the module list is known and the desktop has
 * been measured (SPEC §13): only the focused one is awake. Then starts saving.
 * Without `restore` (or a saved session) the shell's own first open stands.
 */
function useSession() {
  useEffect(() => {
    let stopSave: (() => void) | undefined;
    let cancelled = false;
    let unsubModules: (() => void) | undefined;
    const go = () => {
      if (cancelled) return;
      unsubModules?.();
      unsubModules = undefined;
      if (wantsRestore()) restoreSession(loadSession(), macTop());
      stopSave = startPersistence();
    };
    // The measure effect of the shell runs right after this one: wait a tick for the area.
    const begin = () => {
      if (useModules.getState().list.length > 0) go();
      else unsubModules = useModules.subscribe((s) => s.list.length > 0 && go());
    };
    const t = setTimeout(begin, 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
      unsubModules?.();
      stopSave?.();
    };
  }, []);
}

export function useDesktopEffects(): void {
  useMainTitle();
  useSession();
  useDesktopShortcuts();
  useEffect(() => startSleepPolicy(), []);
}
