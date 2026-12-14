/**
 * Hooks a tool uses to tell its desktop window about itself (Phase 28 §11.4).
 * Outside a desktop window (OS windows, tests) they do nothing.
 */
import { useCallback, useEffect, useId } from "react";
import { useDesktop } from "../store";
import { useWindowHandle } from "./context";

/** The document the tool has open: shown in the title bar, the taskbar preview and the switcher. `null` clears it. */
export function useWindowDocument(name: string | null | undefined, dirty = false): void {
  const id = useWindowHandle()?.id;
  useEffect(() => {
    if (!id) return;
    useDesktop.getState().setDoc(id, name ? { name, dirty } : null);
  }, [id, name, dirty]);
  useEffect(() => {
    if (!id) return;
    return () => useDesktop.getState().setDoc(id, null);
  }, [id]);
}

/**
 * Holds the window awake while `reason` is set (recording, a render in the
 * webview, an unlocked Vault): the sleep policy skips it and closing asks
 * first, naming the reason. `null` releases the hold.
 */
export function useKeepAwake(reason: string | null | undefined): void {
  const id = useWindowHandle()?.id;
  const key = useId();
  useEffect(() => {
    if (!id) return;
    useDesktop.getState().holdAwake(id, key, reason || null);
    return () => useDesktop.getState().holdAwake(id, key, null);
  }, [id, key, reason]);
}

/**
 * Full screen for the calling tool's window (what Studio mode was, SPEC §11.5).
 * In an OS window or outside any window it reports false and does nothing.
 */
export function useFullscreen(): [boolean, (on: boolean) => void] {
  const id = useWindowHandle()?.id;
  const full = useDesktop((s) => (id ? s.windows[id]?.mode === "fullscreen" : false));
  const set = useCallback(
    (on: boolean) => {
      if (!id) return;
      const w = useDesktop.getState().windows[id];
      if (!w) return;
      useDesktop.getState().setMode(id, on ? "fullscreen" : w.leased ? w.leaseReturn : "normal");
    },
    [id],
  );
  return [full, set];
}
