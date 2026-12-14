/** Test helper: renders a component inside a fake desktop window (Phase 28 §11.1). */
import type { ReactNode } from "react";
import { AppWindowContext, MutableWindowHandle, setDesktopMounted, setKeyTarget, type AppWindowInfo } from "@/desktop/window/context";

export function fakeWindow(over: Partial<AppWindowInfo> = {}) {
  const handle = new MutableWindowHandle({
    id: "w1",
    app: "flipbook",
    focused: true,
    visible: true,
    resizing: false,
    mode: "normal",
    minimized: false,
    size: { w: 900, h: 540 },
    root: null,
    ...over,
  });
  const wrapper = ({ children }: { children: ReactNode }) => <AppWindowContext.Provider value={handle}>{children}</AppWindowContext.Provider>;
  return { handle, wrapper };
}

/** Keys route by window as they do on the desktop; `focused` is the id that gets them (null: another window). */
export function routeKeys(focused: string | null): () => void {
  setDesktopMounted(true);
  setKeyTarget(focused);
  return () => setDesktopMounted(false);
}
