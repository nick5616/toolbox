import { activateItem, currentTaskbarItems } from "@/desktop/taskbar/actions";
import { digitItem } from "@/desktop/taskbar/model";
import { useDesktop } from "@/desktop/store";
import { currentCommand } from "@/lib/commands";
import { useShortcut } from "@/lib/shortcuts";
import { useUI } from "@/state/ui";

/** The command id a tool registers (with `useCommands`) to open its file picker; Mod+O runs it. */
export const ADD_FILES_COMMAND = "tool.addFiles";

/** Runs the current tool's "add files" command. Returns false when no tool registered one. */
export function runAddFiles(): boolean {
  const c = currentCommand(ADD_FILES_COMMAND);
  if (!c || !(c.enabled?.() ?? true)) return false;
  void Promise.resolve(c.run());
  return true;
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => `Mod+${d}`);

/**
 * The shell's global shortcuts (Phase 28 §10; every one is `global: true`, so they work whichever window has
 * focus). Mod+K (Start) lives in `Start`; the window shortcuts (Mod+`, Mod+M, snapping, show desktop…) in the
 * window manager.
 */
export function useShellShortcuts(): void {
  const paletteOpen = useUI((s) => s.paletteOpen);
  const dropOpen = useUI((s) => s.drop !== null);
  const logOpen = useUI((s) => s.expandedLogJobId !== null);
  const focusedApp = useDesktop((s) => (s.focused ? (s.windows[s.focused]?.app ?? null) : null));

  // Mod+n = the n-th taskbar app, with the taskbar's own click semantics: open, focus, or minimise when focused.
  useShortcut(
    DIGITS,
    (e) => {
      const item = digitItem(currentTaskbarItems(), Number(e.key));
      if (item) activateItem(item);
    },
    { global: true },
  );
  useShortcut("Mod+O", () => void runAddFiles(), { global: true });
  useShortcut("?", () => useUI.getState().setShortcutsOpen(!useUI.getState().shortcutsOpen), { global: true });
  // The Downloader owns Mod+L (focus the link box) while it is the focused app.
  useShortcut("Mod+L", () => useUI.getState().navigate("library"), { when: focusedApp !== "downloader", global: true });
  useShortcut("Mod+,", () => useUI.getState().navigate("settings"), { global: true });
  useShortcut("Mod+J", () => useUI.getState().setTrayOpen(!useUI.getState().trayOpen), { global: true });

  // Esc closes the topmost overlay. Start closes itself; `paletteOpen` is the render-time value, so this
  // never double-closes in the same event.
  useShortcut(
    "Escape",
    () => {
      const ui = useUI.getState();
      if (paletteOpen) return;
      if (dropOpen) ui.setDrop(null);
      else if (logOpen) ui.setExpandedLogJobId(null);
    },
    { allowInInputs: true, preventDefault: false, global: true, when: !paletteOpen && (dropOpen || logOpen) },
  );
}
