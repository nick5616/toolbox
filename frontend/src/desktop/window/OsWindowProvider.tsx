/**
 * The window contract for OS windows (pop-out tool and part windows): the same
 * `useAppWindow()` a desktop window gives, from the document's focus,
 * visibility and the viewport size (Phase 28 §11.1). Its id is "", so keys are
 * never filtered: an OS window only gets its own keys anyway.
 */
import { useEffect, useMemo, type ReactNode } from "react";
import type { AppId } from "../types";
import { AppWindowContext, MutableWindowHandle } from "./context";

export function OsWindowProvider({ app, children }: { app: AppId; children: ReactNode }) {
  const handle = useMemo(
    () =>
      new MutableWindowHandle({
        id: "",
        app,
        focused: typeof document !== "undefined" ? document.hasFocus() : true,
        visible: typeof document !== "undefined" ? !document.hidden : true,
        resizing: false,
        mode: "normal",
        minimized: false,
        size: { w: typeof window !== "undefined" ? window.innerWidth : 0, h: typeof window !== "undefined" ? window.innerHeight : 0 },
        root: null,
      }),
    [app],
  );
  useEffect(() => {
    let raf = 0;
    const focus = () => handle.update({ focused: document.hasFocus() });
    const vis = () => handle.update({ visible: !document.hidden, minimized: document.hidden });
    const size = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => handle.update({ size: { w: window.innerWidth, h: window.innerHeight } }));
    };
    window.addEventListener("focus", focus);
    window.addEventListener("blur", focus);
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("resize", size);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", focus);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("resize", size);
    };
  }, [handle]);
  return <AppWindowContext.Provider value={handle}>{children}</AppWindowContext.Provider>;
}
