import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DESKTOP_SHORTCUTS } from "@/desktop/shortcuts";
import { useCommandRegistry } from "@/lib/commands";
import { useUI } from "@/state/ui";
import { GLOBAL_SHORTCUTS, ShortcutsOverlay, WINDOW_SHORTCUT_LABELS, windowShortcutRows } from "./ShortcutsOverlay";

beforeEach(() => {
  useCommandRegistry.setState({ commands: {} });
  useUI.setState({ shortcutsOpen: true });
});

describe("ShortcutsOverlay", () => {
  it("has a Windows section with every desktop shortcut and a description", () => {
    render(<ShortcutsOverlay />);
    const section = screen.getByRole("region", { name: "Windows" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(DESKTOP_SHORTCUTS.length);
    expect(windowShortcutRows().map((r) => r.combo)).toEqual([...DESKTOP_SHORTCUTS]);
    for (const combo of DESKTOP_SHORTCUTS) expect(WINDOW_SHORTCUT_LABELS[combo].length).toBeGreaterThan(8);
    expect(within(section).getByText("Show the desktop, or bring the windows back")).toBeTruthy();
  });

  it("describes Mod+digit as taskbar apps (Mod+J comes from the shell's own command)", () => {
    render(<ShortcutsOverlay />);
    const everywhere = screen.getByRole("region", { name: "Everywhere" });
    expect(within(everywhere).getByText(/taskbar apps 1 to 9/)).toBeTruthy();
    expect(GLOBAL_SHORTCUTS.map((g) => g.combo)).not.toContain("Mod+J");
    expect(within(everywhere).queryByText(/sidebar/i)).toBeNull();
  });
});
