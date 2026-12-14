import { useMemo } from "react";
import { Kbd } from "@/components";
import { DESKTOP_SHORTCUTS } from "@/desktop/shortcuts";
import { useCommandRegistry } from "@/lib/commands";
import { useShortcut } from "@/lib/shortcuts";
import { useUI } from "@/state/ui";
import { ADD_FILES_COMMAND } from "./useShellShortcuts";
import styles from "./ShortcutsOverlay.module.css";

interface Row {
  id: string;
  label: string;
  combo: string;
}

/** Shortcuts the shell binds itself (not in the command registry). */
export const GLOBAL_SHORTCUTS: Row[] = [
  { id: "palette", label: "Start: search tools, actions and files", combo: "Mod+K" },
  { id: "add", label: "Add files in the focused window", combo: "Mod+O" },
  { id: "digits", label: "Open, focus or minimise taskbar apps 1 to 9 (the digits show in their tooltips)", combo: "Mod+1" },
  { id: "activity", label: "Activity: jobs and notifications", combo: "Mod+J" },
  { id: "library", label: "Library", combo: "Mod+L" },
  { id: "settings", label: "Settings", combo: "Mod+," },
  { id: "keys", label: "This list", combo: "?" },
];

/** What each window shortcut does (`DESKTOP_SHORTCUTS` is the list of keys; the window manager binds them). */
export const WINDOW_SHORTCUT_LABELS: Record<(typeof DESKTOP_SHORTCUTS)[number], string> = {
  "Mod+`": "Switch windows (hold Mod, tap ` to move)",
  "Mod+Shift+`": "Switch windows, backwards",
  "Mod+Shift+W": "Close the focused window",
  "Mod+M": "Minimise the focused window",
  "Mod+Shift+M": "Restore the last minimised window",
  "Mod+Alt+ArrowUp": "Maximise, or restore from maximised",
  "Mod+Alt+ArrowDown": "Restore, or minimise from normal",
  "Mod+Alt+ArrowLeft": "Snap to the left half (repeat for the thirds)",
  "Mod+Alt+ArrowRight": "Snap to the right half (repeat for the thirds)",
  "Mod+Alt+Z": "Snap layouts for the focused window",
  "Mod+Shift+F": "Full screen on or off",
  "Mod+Backslash": "Show the desktop, or bring the windows back",
  F6: "Move keyboard focus between the taskbar, the desktop and the window",
  "Shift+F6": "The same, backwards",
};

/** The "Windows" section's rows. */
export function windowShortcutRows(): Row[] {
  return DESKTOP_SHORTCUTS.map((combo) => ({ id: `win:${combo}`, label: WINDOW_SHORTCUT_LABELS[combo], combo }));
}

/** Splits registry shortcuts into the shell's and the current tool's. */
export function shortcutRows(commands: Record<string, { id: string; title: string; shortcut?: string; enabled?: () => boolean }>): { global: Row[]; tool: Row[] } {
  const global = [...GLOBAL_SHORTCUTS];
  const tool: Row[] = [];
  const have = new Set(global.map((g) => g.combo));
  for (const c of Object.values(commands)) {
    if (!c.shortcut || c.id === ADD_FILES_COMMAND || (c.enabled && !c.enabled())) continue;
    const row = { id: c.id, label: c.title, combo: c.shortcut };
    if (c.id.startsWith("shell.")) {
      if (!have.has(c.shortcut)) global.push(row);
    } else {
      tool.push(row);
    }
  }
  return { global, tool };
}

/** The "Keyboard shortcuts" overlay: `?` or the Start footer opens it, Esc closes it. */
export function ShortcutsOverlay() {
  const open = useUI((s) => s.shortcutsOpen);
  const close = () => useUI.getState().setShortcutsOpen(false);
  const commands = useCommandRegistry((s) => s.commands);
  useShortcut("Escape", close, { when: open, allowInInputs: true, global: true });
  const { global, tool } = useMemo(() => shortcutRows(commands), [commands]);
  const windows = useMemo(windowShortcutRows, []);
  if (!open) return null;
  const group = (title: string, rows: Row[]) =>
    rows.length === 0 ? null : (
      <section className={styles.group} aria-label={title}>
        <h3 className={styles.heading}>{title}</h3>
        <ul className={styles.list}>
          {rows.map((r) => (
            <li key={r.id} className={styles.row}>
              <span className={styles.label}>{r.label}</span>
              {r.id === "digits" ? <Kbd combo="Mod+1" /> : <Kbd combo={r.combo} />}
              {r.id === "digits" && <span className={styles.to}>to</span>}
              {r.id === "digits" && <Kbd combo="Mod+9" />}
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <div className={styles.backdrop} onMouseDown={close}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className={styles.title}>Keyboard shortcuts</h2>
        <div className={styles.body}>
          {group("Everywhere", global)}
          {group("Windows", windows)}
          {group("In this tool", tool)}
          {tool.length === 0 && <p className={styles.none}>This tool has no shortcuts of its own.</p>}
        </div>
      </div>
    </div>
  );
}
