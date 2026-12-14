/**
 * The desktop's window shortcuts (Phase 28 §10). Tools never bind these
 * (`contract.test.ts`). W2 binds them (`useDesktopShortcuts`) and lists them
 * in the shortcuts overlay.
 */
export const DESKTOP_SHORTCUTS = [
  "Mod+`",
  "Mod+Shift+`",
  "Mod+Shift+W",
  "Mod+M",
  "Mod+Shift+M",
  "Mod+Alt+ArrowUp",
  "Mod+Alt+ArrowDown",
  "Mod+Alt+ArrowLeft",
  "Mod+Alt+ArrowRight",
  "Mod+Alt+Z",
  "Mod+Shift+F",
  "Mod+Backslash",
  "F6",
  "Shift+F6",
] as const;
