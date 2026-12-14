/**
 * Which window's snap-layouts flyout is open (Phase 28 §4.4): opened by
 * hovering the maximise button for 400 ms, or by Mod+Alt+Z. The layouts are
 * data so the flyout and its tests share them.
 */
import { create } from "zustand";
import type { SnapZone, WindowId } from "../types";

export const LAYOUT_HOVER_MS = 400;

export interface SnapLayout {
  id: string;
  label: string;
  zones: SnapZone[];
}

/** Halves, quarters, thirds, and two thirds + one third (both ways). */
export const SNAP_LAYOUTS: readonly SnapLayout[] = [
  { id: "halves", label: "Two halves", zones: ["left", "right"] },
  { id: "quarters", label: "Four quarters", zones: ["top-left", "top-right", "bottom-left", "bottom-right"] },
  { id: "thirds", label: "Three columns", zones: ["left-third", "center-third", "right-third"] },
  { id: "wide-left", label: "Wide left, narrow right", zones: ["left-two-thirds", "right-third"] },
  { id: "wide-right", label: "Narrow left, wide right", zones: ["left-third", "right-two-thirds"] },
];

export const ZONE_LABEL: Record<SnapZone, string> = {
  left: "Left half",
  right: "Right half",
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  "left-third": "Left third",
  "center-third": "Middle third",
  "right-third": "Right third",
  "left-two-thirds": "Left two thirds",
  "right-two-thirds": "Right two thirds",
};

interface LayoutsState {
  openFor: WindowId | null;
  /** True when opened from the keyboard: the flyout takes focus. */
  byKey: boolean;
  show: (id: WindowId, byKey?: boolean) => void;
  hide: () => void;
}

export const useSnapLayouts = create<LayoutsState>((set) => ({
  openFor: null,
  byKey: false,
  show: (openFor, byKey = false) => set({ openFor, byKey }),
  hide: () => set((s) => (s.openFor === null ? s : { openFor: null, byKey: false })),
}));
