/**
 * The desktop's window manager types (Phase 28, SPEC §4.1). FROZEN in W0:
 * builders may add helpers next to these, never change the shapes.
 */

/** Something that opens in a window: a module id, or "library" / "settings". */
export type AppId = string;

/** One open family or app: the family's root app id (`familyRoot`), else the app id. */
export type WindowId = AppId;

/** CSS px in desktop-area coordinates (top-left of the area under the macOS strip). */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SnapZone =
  | "left"
  | "right"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "left-third"
  | "center-third"
  | "right-third"
  | "left-two-thirds"
  | "right-two-thirds";

export const SNAP_ZONES: readonly SnapZone[] = [
  "left",
  "right",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "left-third",
  "center-third",
  "right-third",
  "left-two-thirds",
  "right-two-thirds",
];

export type WindowMode = "normal" | "maximized" | "fullscreen";

export interface WindowDoc {
  name: string;
  dirty: boolean;
}

export interface WindowState {
  id: WindowId;
  /** The family member shown. */
  app: AppId;
  /** The normal frame (kept while maximised, snapped or full screen). */
  frame: Frame;
  mode: WindowMode;
  /** A normal-mode window placed by a snap; its rect comes from the zone. */
  snap: SnapZone | null;
  minimized: boolean;
  awake: boolean;
  /** Full screen only because the tool leased it (Picks Rounds); ends when the lease does. */
  leased: boolean;
  /** The mode to go back to when a lease ends. */
  leaseReturn: WindowMode;
  /** Monotonic counter of the last focus (not a time): orders the switcher and the sleep policy. */
  focusSeq: number;
  /** Set by the tool (`useWindowDocument`): title bar, taskbar preview, switcher. */
  doc: WindowDoc | null;
  /** Unix ms. */
  openedAt: number;
  /** Unix ms of the last minimise (0 = not minimised); the sleep timer counts from it. */
  minimizedAt: number;
  /** Unix ms the window fell asleep (0 = awake). */
  asleepAt: number;
  /** Reasons the tool holds the window awake (`useKeepAwake`), by holder key. */
  keepAwake: Record<string, string>;
}

export interface DesktopState {
  windows: Record<WindowId, WindowState>;
  /** Back → front; z-index = base + index (never grows). */
  order: WindowId[];
  /** null = the desktop itself. */
  focused: WindowId | null;
  seq: number;
  showingDesktop: { restore: WindowId[] } | null;
}

/** Where a window came from, for the open animation (a launcher's rect). */
export interface OpenFrom {
  x: number;
  y: number;
  w: number;
  h: number;
}
