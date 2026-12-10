/**
 * The run the Terminal tab shows per item. The Runs tab sets it (a click on a
 * row) and the Terminal tab reads it; kept apart from foundry/state.ts, which
 * is frozen.
 */
import { create } from "zustand";

interface RunSelection {
  /** itemId -> runId the user picked ("" or absent = follow the live/latest run). */
  byItem: Record<string, string>;
  select: (itemId: string, runId: string) => void;
}

export const useRunSelection = create<RunSelection>((set, get) => ({
  byItem: {},
  select: (itemId, runId) => set({ byItem: { ...get().byItem, [itemId]: runId } }),
}));
