/** Fixed z-index layers of the desktop (Phase 28 §4.5). Windows sit at WINDOW_Z_BASE + their index in `order`. */
export const Z = {
  surface: 0,
  widgets: 10,
  /** Windows: 100 + index (see store.WINDOW_Z_BASE). */
  windowsBase: 100,
  /** Snap preview under the dragged window is drawn by the frame itself. */
  taskbar: 1000,
  flyout: 1100,
  /** Full-screen windows cover the taskbar. */
  fullscreen: 1200,
  switcher: 1300,
  /** Palette, toasts, tooltip layer and the drop overlay keep their own (higher) values. */
} as const;
