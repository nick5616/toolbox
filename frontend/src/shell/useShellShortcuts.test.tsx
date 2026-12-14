import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { commandKey, useCommandRegistry } from "@/lib/commands";
import { setNavigator, useUI } from "@/state/ui";
import { usePrefs } from "@/desktop/prefs";
import { useDesktop } from "@/desktop/store";
import { descriptor, resetDesktop, setModules } from "@/desktop/testing";
import { ADD_FILES_COMMAND, useShellShortcuts } from "./useShellShortcuts";

function Harness() {
  useShellShortcuts();
  return null;
}
const openApp = (a: string) => act(() => void useDesktop.getState().open(a));
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ctrlKey: true, ...init });

let off: () => void;
beforeEach(() => {
  off?.();
  setModules([descriptor("downloader", "Downloader"), descriptor("stems", "Stems"), descriptor("pipelines", "Pipelines")]);
  resetDesktop(["library", "downloader", "stems"]);
  useCommandRegistry.setState({ commands: {} });
  off = setNavigator((view) => void useDesktop.getState().open(view));
});

describe("Mod+1…9 (taskbar apps)", () => {
  it("opens the n-th taskbar app, focuses it, and minimises it when it is already focused", () => {
    render(<Harness />);
    press("2");
    expect(useDesktop.getState().focused).toBe("downloader");
    press("3");
    expect(useDesktop.getState().focused).toBe("stems");
    press("2");
    expect(useDesktop.getState().focused).toBe("downloader");
    press("2");
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
    expect(useDesktop.getState().focused).toBe("stems");
    press("2");
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(false);
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("counts pinned apps first, then running ones, and ignores a digit with no app", () => {
    render(<Harness />);
    openApp("pipelines");
    openApp("stems");
    press("4");
    expect(useDesktop.getState().focused).toBe("pipelines");
    const before = useDesktop.getState().focused;
    press("9");
    expect(useDesktop.getState().focused).toBe(before);
    usePrefs.setState({ pins: ["stems"] });
    press("1");
    expect(useDesktop.getState().focused).toBe("stems");
  });

  it("works from whichever window has focus", () => {
    render(<Harness />);
    openApp("stems");
    press("1");
    expect(useDesktop.getState().focused).toBe("library");
  });
});

describe("the other global shortcuts", () => {
  it("Mod+J toggles Activity, ? toggles the shortcuts overlay, Mod+, opens Settings", () => {
    render(<Harness />);
    press("j");
    expect(useUI.getState().trayOpen).toBe(true);
    press("j");
    expect(useUI.getState().trayOpen).toBe(false);
    fireEvent.keyDown(window, { key: "?" });
    expect(useUI.getState().shortcutsOpen).toBe(true);
    press(",");
    expect(useDesktop.getState().focused).toBe("settings");
  });

  it("Mod+L opens the Library, except in the Downloader, which owns it", () => {
    render(<Harness />);
    openApp("stems");
    press("l");
    expect(useDesktop.getState().focused).toBe("library");
    openApp("downloader");
    press("l");
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("Mod+O runs the focused window's own add-files command", () => {
    const mine = vi.fn();
    const other = vi.fn();
    useCommandRegistry.setState({
      commands: {
        [commandKey(ADD_FILES_COMMAND, "downloader")]: { id: ADD_FILES_COMMAND, title: "Add", section: "Actions", scope: "downloader", run: other },
        [commandKey(ADD_FILES_COMMAND, "stems")]: { id: ADD_FILES_COMMAND, title: "Add", section: "Actions", scope: "stems", run: mine },
      },
    });
    render(<Harness />);
    openApp("downloader");
    openApp("stems");
    press("o");
    expect(mine).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });

  it("Mod+Backslash no longer toggles a sidebar", () => {
    render(<Harness />);
    const before = useUI.getState().sidebarCollapsed;
    press("\\");
    expect(useUI.getState().sidebarCollapsed).toBe(before);
  });
});
