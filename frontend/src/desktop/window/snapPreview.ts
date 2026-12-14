/**
 * The translucent snap preview shown under a window being dragged to an edge
 * (Phase 28 §4.4). A tiny store of its own, so a change of region re-renders
 * only the preview element and never the window being dragged.
 */
import { create } from "zustand";
import type { Frame } from "../types";

interface SnapPreviewState {
  /** The target rect in desktop-area coordinates, or null when nothing would snap. */
  rect: Frame | null;
  /** Which window is being dragged. */
  id: string | null;
  set: (id: string | null, rect: Frame | null) => void;
}

export const useSnapPreview = create<SnapPreviewState>((set) => ({
  rect: null,
  id: null,
  set: (id, rect) => set((s) => (s.id === id && s.rect === rect ? s : { id, rect })),
}));
