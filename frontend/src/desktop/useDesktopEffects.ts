/**
 * Desktop-wide effects (Phase 28): the main OS window's title. W1 adds the
 * sleep policy timer, persistence and session restore here.
 */
import { useEffect } from "react";
import { DesktopService } from "@/lib/api";
import { useModules } from "@/state/modules";
import { appMeta } from "./apps";
import { useDesktop } from "./store";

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

export function useDesktopEffects(): void {
  useMainTitle();
}
