/**
 * Keeps a desktop window's `useAppWindow()` handle in step with the store, the
 * page's visibility and its content size (Phase 28 §11.1).
 */
import { useEffect, useMemo } from "react";
import { isWindowVisible, useDesktop, useWindow } from "../store";
import type { WindowId } from "../types";
import { MutableWindowHandle } from "./context";

export function useFrameHandle(id: WindowId, root: HTMLElement | null): MutableWindowHandle {
  const w = useWindow(id);
  const focused = useDesktop((s) => s.focused === id);
  const visible = useDesktop((s) => isWindowVisible(s, id));
  const resizing = useDesktop((s) => s.interacting === id);
  const handle = useMemo(
    () =>
      new MutableWindowHandle({
        id,
        app: w?.app ?? id,
        focused: false,
        visible: true,
        resizing: false,
        mode: w?.mode ?? "normal",
        minimized: false,
        size: { w: 0, h: 0 },
        root: null,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  const hidden = typeof document !== "undefined" && document.hidden;
  useEffect(() => {
    if (!w) return;
    handle.update({ app: w.app, focused, visible: visible && !hidden, resizing, mode: w.mode, minimized: w.minimized, root });
  }, [handle, w, focused, visible, resizing, root, hidden]);
  useEffect(() => {
    const onVis = () => handle.update({ visible: !document.hidden && isWindowVisible(useDesktop.getState(), id) });
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [handle, id]);
  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => handle.update({ size: { w: root.clientWidth, h: root.clientHeight } }));
    });
    ro.observe(root);
    handle.update({ size: { w: root.clientWidth, h: root.clientHeight } });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [handle, root]);
  return handle;
}
