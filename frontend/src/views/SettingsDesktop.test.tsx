import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pick = vi.hoisted(() => vi.fn());
vi.mock("@/blocks/library-picker", () => ({ pickFromLibrary: (...a: unknown[]) => pick(...a) }));

import { usePrefs, WIDGET_IDS } from "@/desktop/prefs";
import { SettingsDesktop } from "./SettingsDesktop";

beforeEach(() => {
  pick.mockReset();
  usePrefs.setState({
    restore: true,
    autoHide: "short",
    wallpaper: { kind: "gradient" },
    widgets: WIDGET_IDS.map((id) => ({ id, on: true })),
    sleepMinutes: 20,
    reduceMotion: false,
  });
});

afterEach(() => cleanup());

describe("Settings → Desktop", () => {
  it("has every preference from the spec", () => {
    render(<SettingsDesktop />);
    expect(screen.getByRole("switch", { name: "Reopen my windows at start" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Taskbar auto-hide" })).toBeTruthy();
    expect(screen.getByText("Wallpaper")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Widgets" })).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "Sleep minimised windows after" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Reduce motion" })).toBeTruthy();
  });

  it("switches write through usePrefs", () => {
    render(<SettingsDesktop />);
    fireEvent.click(screen.getByRole("switch", { name: "Reopen my windows at start" }));
    expect(usePrefs.getState().restore).toBe(false);
    fireEvent.click(screen.getByRole("switch", { name: "Reduce motion" }));
    expect(usePrefs.getState().reduceMotion).toBe(true);
  });

  it("sets the taskbar auto-hide", () => {
    render(<SettingsDesktop />);
    fireEvent.click(screen.getByRole("radio", { name: "Always" }));
    expect(usePrefs.getState().autoHide).toBe("always");
    fireEvent.click(screen.getByRole("radio", { name: "Never" }));
    expect(usePrefs.getState().autoHide).toBe("never");
  });

  it("sleep minutes stay within 5–120", () => {
    render(<SettingsDesktop />);
    const input = screen.getByRole("spinbutton", { name: "Sleep minimised windows after" });
    fireEvent.change(input, { target: { value: "500" } });
    fireEvent.blur(input);
    expect(usePrefs.getState().sleepMinutes).toBe(120);
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.blur(input);
    expect(usePrefs.getState().sleepMinutes).toBe(5);
  });

  it("chooses a wallpaper from the Library and goes back to the gradient", async () => {
    pick.mockResolvedValue(["C:/Lib/sky.jpg"]);
    render(<SettingsDesktop />);
    fireEvent.click(screen.getByRole("button", { name: "Choose from Library…" }));
    await waitFor(() => expect(usePrefs.getState().wallpaper).toEqual({ kind: "picture", path: "C:/Lib/sky.jpg" }));
    expect(pick.mock.calls[0]?.[0]).toMatchObject({ multiple: false });
    expect(await screen.findByText("sky.jpg")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use gradient" }));
    expect(usePrefs.getState().wallpaper).toEqual({ kind: "gradient" });
  });

  it("a cancelled Library pick leaves the wallpaper alone", async () => {
    pick.mockResolvedValue([]);
    render(<SettingsDesktop />);
    fireEvent.click(screen.getByRole("button", { name: "Choose from Library…" }));
    await waitFor(() => expect(pick).toHaveBeenCalled());
    expect(usePrefs.getState().wallpaper).toEqual({ kind: "gradient" });
  });

  it("turns widgets on and off and reorders them, including the ones that are off", () => {
    render(<SettingsDesktop />);
    const group = within(screen.getByRole("group", { name: "Widgets" }));
    fireEvent.click(group.getByRole("switch", { name: "Latest results" }));
    expect(usePrefs.getState().widgets.find((w) => w.id === "results")?.on).toBe(false);
    fireEvent.click(group.getByRole("button", { name: "Move Pick up again up" }));
    expect(usePrefs.getState().widgets.map((w) => w.id)).toEqual(["jobs", "needs", "continue", "results", "next", "inbox", "actions", "later", "resurface"]);
    // The first can't go up, the last can't go down.
    expect(group.getByRole("button", { name: "Move Working on it up" }).hasAttribute("disabled") || (group.getByRole("button", { name: "Move Working on it up" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
