/**
 * The window switcher's state (Phase 28 §10): hold Mod, tap ` to move through
 * the windows (most recently used first), release Mod to go there.
 */
import { create } from "zustand";
import { useDesktop } from "../store";
import type { WindowId } from "../types";

interface SwitcherState {
  open: boolean;
  /** Windows, most recently focused first, as they were when the switcher opened. */
  ids: WindowId[];
  index: number;
  /** Opened from the taskbar menu: stays open until a window is chosen or Esc (no Mod to release). */
  sticky: boolean;
  /** Opens (or steps when already open). The first step selects the previous window, as Alt+Tab does. */
  start: (dir?: 1 | -1, sticky?: boolean) => void;
  step: (dir: 1 | -1) => void;
  setIndex: (i: number) => void;
  /** Goes to the selected window (or `i`) and closes. */
  commit: (i?: number) => void;
  cancel: () => void;
}

export const useSwitcher = create<SwitcherState>((set, get) => ({
  open: false,
  ids: [],
  index: 0,
  sticky: false,
  start: (dir = 1, sticky = false) => {
    const s = get();
    if (s.open) {
      s.step(dir);
      return;
    }
    const ids = useDesktop.getState().mru();
    if (ids.length === 0) return;
    const n = ids.length;
    // The first window is the one you're in: tapping once moves to the one before it.
    const index = n === 1 ? 0 : dir === 1 ? 1 : n - 1;
    set({ open: true, ids, index, sticky });
  },
  step: (dir) => {
    const { ids, index } = get();
    if (ids.length === 0) return;
    set({ index: (index + dir + ids.length) % ids.length });
  },
  setIndex: (index) => set({ index }),
  commit: (i) => {
    const { ids, index } = get();
    const id = ids[i ?? index];
    set({ open: false, ids: [], index: 0, sticky: false });
    if (id && useDesktop.getState().windows[id]) useDesktop.getState().focus(id);
  },
  cancel: () => set({ open: false, ids: [], index: 0, sticky: false }),
}));
