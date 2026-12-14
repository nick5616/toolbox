import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { Category, DepSource, DepState, ModuleStatus, type DepStatus } from "@/lib/api";
import { commandKey, useCommandRegistry, type Command } from "@/lib/commands";
import { TOOL_MIME } from "@/lib/fileDrag";
import { useDeps } from "@/state/deps";
import { setNavigator, useUI } from "@/state/ui";
import { useNavGroups } from "@/shell/nav";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { descriptor, resetDesktop, setModules } from "../testing";
import { openStartPick, useStartPick } from "./pick";
import { Start } from "./Start";

const dep = (id: string, state: DepState, required: boolean): DepStatus =>
  ({ id, name: id, purpose: "", state, version: "", path: "", source: DepSource.$zero, managed: false, required, requiredBy: null, recommendedBy: null, installHint: "", error: "", checkedAt: 0 }) as DepStatus;

const mod = (id: string, name: string, category: Category, order: number, extra = {}) => descriptor(id, name, { category, order, ...extra });

let off: () => void;
beforeEach(() => {
  setModules([
    mod("stems", "Stems", Category.CategoryAudio, 1, { tagline: "Split a song into parts" }),
    mod("conv", "Converter", Category.CategoryMedia, 2),
    mod("bg", "Remover", Category.CategoryImage, 3),
    mod("soon", "Later", Category.CategoryImage, 4, { status: ModuleStatus.StatusComingSoon }),
  ]);
  resetDesktop(["library", "pipelines"]);
  useDeps.getState().setAll([]);
  useCommandRegistry.setState({ commands: {} });
  useStartPick.setState({ onPick: null });
  off = setNavigator((view) => void useDesktop.getState().open(view));
  useUI.setState({ paletteOpen: true });
});
afterEach(() => off());

const names = () => screen.getAllByRole("option").map((o) => o.textContent ?? "");

describe("Start: all tools", () => {
  it("is a dialog with search first, the groups of the old sidebar, Library and Pipelines", () => {
    render(<Start />);
    expect(screen.getByRole("dialog", { name: "Start" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
    for (const label of ["Video & media", "Audio", "Images", "Automation", "Pinned"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("start-library").length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("start-pipelines").length).toBeGreaterThan(0);
  });

  it("collapses a group and remembers it; coming soon starts collapsed", () => {
    render(<Start />);
    expect(screen.queryByText("Later")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Coming soon/i }));
    expect(screen.getByText("Later").closest("[role=option]")?.textContent).toContain("SOON");
    fireEvent.click(screen.getByRole("button", { name: /Audio/ }));
    expect(screen.queryByText("Stems")).toBeNull();
    expect(useUI.getState().collapsedGroups).toEqual(["audio"]);
    fireEvent.click(screen.getByRole("button", { name: /Audio/ }));
    expect(screen.getByText("Stems")).toBeTruthy();
  });

  it("shows a tool's tagline and opens it in a window when clicked", () => {
    render(<Start />);
    const row = screen.getAllByTestId("start-stems")[0]!;
    expect(row.textContent).toContain("Split a song into parts");
    fireEvent.click(row);
    expect(useDesktop.getState().focused).toBe("stems");
    expect(useUI.getState().paletteOpen).toBe(false);
    expect(useUI.getState().recentTools[0]).toBe("stems");
  });

  it("nests a variant under its base, even when its order differs", () => {
    setModules([
      mod("editor", "Video Editor", Category.CategoryMedia, 1),
      mod("other", "Other", Category.CategoryMedia, 2),
      mod("studio", "Edit Studio", Category.CategoryMedia, 9, { base: "editor" }),
    ]);
    render(<Start />);
    const all = screen.getAllByRole("option").map((o) => o.getAttribute("data-testid"));
    const at = (id: string) => all.lastIndexOf(`start-${id}`);
    expect(at("studio")).toBe(at("editor") + 1);
    expect(at("other")).toBe(at("studio") + 1);
    const { result } = renderHook(() => useNavGroups());
    expect(result.current.tools.find((t) => t.id === "studio")?.variantOf).toBe("editor");
  });

  it("makes each tool a file drop target and a tool drag source", () => {
    render(<Start />);
    const row = screen.getAllByTestId("start-conv")[0]!;
    expect(row.id).toBe("tool-drop:conv");
    expect(row.hasAttribute("data-file-drop-target")).toBe(true);
    const data: Record<string, string> = {};
    fireEvent.dragStart(row, { dataTransfer: { setData: (k: string, v: string) => (data[k] = v), types: [] } });
    expect(data[TOOL_MIME]).toBe("conv");
  });
});

describe("Start: pins and recent", () => {
  it("pins and unpins from the hover button; the Pinned grid follows the taskbar's pins", () => {
    render(<Start />);
    fireEvent.click(screen.getByRole("button", { name: "Pin Converter" }));
    expect(usePrefs.getState().pins).toEqual(["library", "pipelines", "conv"]);
    const pinned = screen.getByRole("region", { name: "Pinned" });
    expect(within(pinned).getByText("Converter")).toBeTruthy();
    fireEvent.click(within(pinned).getByRole("button", { name: "Unpin Converter" }));
    expect(usePrefs.getState().pins).toEqual(["library", "pipelines"]);
  });

  it("reorders pinned tiles by dropping a tool on one", () => {
    usePrefs.setState({ pins: ["library", "pipelines", "conv"] });
    render(<Start />);
    const pinned = screen.getByRole("region", { name: "Pinned" });
    const tile = within(pinned).getByTestId("start-library");
    fireEvent.drop(tile, { dataTransfer: { types: [TOOL_MIME], getData: (k: string) => (k === TOOL_MIME ? "conv" : "") } });
    expect(usePrefs.getState().pins).toEqual(["conv", "library", "pipelines"]);
  });

  it("lists recent apps, not only pinned ones", () => {
    useUI.setState({ recentTools: ["stems", "bg"] });
    render(<Start />);
    const recent = screen.getByRole("region", { name: "Recent" });
    expect(within(recent).getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Stems"), expect.stringContaining("Remover")]);
  });
});

describe("Start: search", () => {
  it("filters, and Enter runs the top hit", () => {
    render(<Start />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "conv" } });
    expect(names()).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useDesktop.getState().focused).toBe("conv");
  });

  it("matches a tool by its tagline", () => {
    render(<Start />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "split song" } });
    expect(names()[0]).toContain("Stems");
  });

  it("orders commands: the focused window's first under its app's name, then global, then other windows' labelled with their app", () => {
    act(() => {
      useDesktop.getState().open("conv");
      useDesktop.getState().open("stems");
    });
    const run = { global: vi.fn(), mine: vi.fn(), other: vi.fn() };
    const cmds: Record<string, Command> = {
      g: { id: "g", title: "Do the thing", section: "Actions", run: run.global },
      [commandKey("m", "stems")]: { id: "m", title: "Do the stems thing", section: "Actions", scope: "stems", run: run.mine },
      [commandKey("o", "conv")]: { id: "o", title: "Do the convert thing", section: "Actions", scope: "conv", run: run.other },
      [commandKey("x", "closed")]: { id: "x", title: "Do the closed thing", section: "Actions", scope: "closed", run: vi.fn() },
    };
    useCommandRegistry.setState({ commands: cmds });
    render(<Start />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "do the" } });
    expect(names().map((n) => n.replace(/\s+/g, " ").trim())).toEqual(["Do the stems thing", "Do the thing", "Converter: Do the convert thing"]);
    expect(screen.getByRole("region", { name: "Stems" })).toBeTruthy();
    // Another window's command focuses its window first.
    fireEvent.click(screen.getAllByRole("option")[2]!);
    expect(useDesktop.getState().focused).toBe("conv");
    return vi.waitFor(() => expect(run.other).toHaveBeenCalledTimes(1));
  });

  it("hides disabled commands and commands of windows that closed", () => {
    useCommandRegistry.setState({
      commands: {
        a: { id: "a", title: "Hidden thing", section: "Actions", enabled: () => false, run: vi.fn() },
        [commandKey("b", "gone")]: { id: "b", title: "Gone thing", section: "Actions", scope: "gone", run: vi.fn() },
      },
    });
    render(<Start />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "thing" } });
    expect(screen.getByText("No results")).toBeTruthy();
  });

  it("opens with Mod+K and closes with Escape", () => {
    useUI.setState({ paletteOpen: false });
    render(<Start />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on a press outside the panel", () => {
    render(<Start />);
    fireEvent.mouseDown(screen.getByTestId("start-backdrop"));
    expect(useUI.getState().paletteOpen).toBe(false);
  });
});

describe("Start: pick mode and footer", () => {
  it("hands the chosen tool to the picker instead of opening it", () => {
    const pick = vi.fn();
    useUI.setState({ paletteOpen: false });
    act(() => openStartPick(pick));
    render(<Start />);
    expect(screen.getByPlaceholderText("Choose a tool…")).toBeTruthy();
    fireEvent.click(screen.getAllByTestId("start-conv")[0]!);
    expect(pick).toHaveBeenCalledWith("conv");
    expect(useDesktop.getState().windows.conv).toBeUndefined();
    expect(useStartPick.getState().onPick).toBeNull();
  });

  it("has Settings (with the missing-component dot), Setup and Keyboard shortcuts", () => {
    useDeps.getState().setAll([dep("yt-dlp", DepState.DepMissing, true)]);
    render(<Start />);
    expect(screen.getByTestId("dot-warn")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Keyboard shortcuts/ }));
    expect(useUI.getState().shortcutsOpen).toBe(true);
    act(() => useUI.setState({ paletteOpen: true }));
    fireEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    expect(useDesktop.getState().focused).toBe("settings");
  });

  it("shows a red dot when a required component failed", () => {
    useDeps.getState().setAll([dep("ffmpeg", DepState.DepError, true)]);
    render(<Start />);
    expect(screen.getByTestId("dot-danger")).toBeTruthy();
  });
});
