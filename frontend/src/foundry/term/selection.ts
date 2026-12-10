/**
 * Terminal-tab state that outlives the tab (the chamber unmounts a tab when
 * you switch away): the run picked per item (the Runs tab sets it, the
 * Terminal tab reads it) and the interactive session open per item. Kept apart
 * from foundry/state.ts, which is frozen.
 */
import { create } from "zustand";

/** An interactive pseudo-terminal the user opened for an item. */
export interface PtySession {
  kind: "wheel" | "shell";
  ptyId: string;
}

export type TermView = "live" | "transcript";

interface TermUI {
  /** itemId -> runId the user picked (absent = follow the live/latest run). */
  byItem: Record<string, string>;
  /** itemId -> live terminal or transcript (absent = live). */
  views: Record<string, TermView>;
  sessions: Record<string, PtySession>;
  /** Picks a run; `view` also switches between the live terminal and the transcript. */
  select: (itemId: string, runId: string, view?: TermView) => void;
  setView: (itemId: string, view: TermView) => void;
  setSession: (itemId: string, s: PtySession | null) => void;
}

export const useRunSelection = create<TermUI>((set, get) => ({
  byItem: {},
  views: {},
  sessions: {},
  select: (itemId, runId, view) =>
    set({ byItem: { ...get().byItem, [itemId]: runId }, ...(view ? { views: { ...get().views, [itemId]: view } } : {}) }),
  setView: (itemId, view) => set({ views: { ...get().views, [itemId]: view } }),
  setSession: (itemId, s) => {
    const sessions = { ...get().sessions };
    if (s) sessions[itemId] = s;
    else delete sessions[itemId];
    set({ sessions });
  },
}));
