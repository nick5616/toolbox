import { create } from "zustand";
import { useUI } from "@/state/ui";

/**
 * Pick mode: Start opened to choose a tool instead of opening it (the desktop's
 * "New shortcut…", SPEC §8.1). The chosen tool goes to `onPick`; Start closes.
 */
export const useStartPick = create<{ onPick: ((app: string) => void) | null }>(() => ({ onPick: null }));

/** Opens Start in pick mode. */
export function openStartPick(onPick: (app: string) => void): void {
  useStartPick.setState({ onPick });
  useUI.getState().setPaletteOpen(true);
}

/** Opens Start with its search focused (Mod+K, the Start button). */
export function openStart(): void {
  useUI.getState().setPaletteOpen(true);
}
