import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));
const focusWindow = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/windows", async (orig) => ({ ...(await orig<typeof import("@/lib/windows")>()), focusWindow }));
const needs = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("@/state/pipelines", async (orig) => ({ ...(await orig<typeof import("@/state/pipelines")>()), useNeedsYou: () => needs.list }));
const fit = vi.hoisted(() => ({ width: 0 }));
vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: fit.width, height: 44 }) }));

import { JobStatus, WorkspaceKind, type WorkspaceInfo } from "@/lib/api";
import { useToastStore, toast } from "@/components/toast";
import { useFoundry, EMPTY_STATUS } from "@/foundry/state";
import { TOOL_MIME } from "@/lib/fileDrag";
import { EMPTY_FOCUS_STATE, useFocus } from "@/state/focus";
import { EMPTY_LAN_STATE, useLanShare } from "@/state/lanshare";
import { useDesktop as useShell } from "@/state/desktop";
import { setNavigator, useUI } from "@/state/ui";
import { useWindows } from "@/state/windows";
import { useWorkspace } from "@/state/workspace";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { descriptor, job, resetDesktop, setJobs, setModules } from "../testing";
import { Taskbar } from "./Taskbar";

const apps = () => Array.from(document.querySelectorAll<HTMLElement>("[data-taskbar-app]"));
const btn = (id: string) => document.querySelector<HTMLElement>(`[data-taskbar-app="${id}"]`)!;

let offNavigator: () => void = () => undefined;
afterEach(() => offNavigator());

beforeEach(() => {
  // The desktop shell turns `navigate` into "open a window".
  offNavigator = setNavigator((view) => void useDesktop.getState().open(view));
  // The Wails runtime's drag listener asks the document what is under the pointer.
  (document as { elementFromPoint?: unknown }).elementFromPoint = () => null;
  setModules([
    descriptor("downloader", "Downloader"),
    descriptor("stems", "Stems"),
    descriptor("clipboard", "Clipboard"),
    descriptor("pipelines", "Pipelines", { icon: "workflow" }),
    descriptor("foundry", "Foundry"),
    descriptor("focus", "Focus"),
    descriptor("lan-share", "Local File Transfer"),
    descriptor("video-studio", "Video Editor"),
    descriptor("edit-studio", "Edit Studio", { base: "video-studio" }),
  ]);
  resetDesktop(["library", "downloader"]);
  needs.list = [];
  fit.width = 0;
  focusWindow.mockClear();
  useWindows.setState({ open: [] });
  useFocus.setState({ state: EMPTY_FOCUS_STATE });
  useLanShare.setState({ state: EMPTY_LAN_STATE });
  useFoundry.setState({ status: EMPTY_STATUS });
  useShell.setState({ clipboard: { recording: false, paused: false, error: "" } });
  useWorkspace.setState({ current: null, list: [] });
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Taskbar buttons", () => {
  it("lists pinned apps, then running ones in open order, as a toolbar", () => {
    render(<Taskbar />);
    expect(screen.getByRole("toolbar", { name: "Taskbar" })).toBeTruthy();
    expect(apps().map((a) => a.dataset.taskbarApp)).toEqual(["library", "downloader"]);
    act(() => {
      useDesktop.getState().open("stems");
      useDesktop.getState().open("settings");
    });
    expect(apps().map((a) => a.dataset.taskbarApp)).toEqual(["library", "downloader", "stems", "settings"]);
  });

  it("shows each state of the table", () => {
    render(<Taskbar />);
    act(() => {
      for (const a of ["downloader", "stems", "settings", "library"]) useDesktop.getState().open(a);
      useDesktop.getState().minimize("stems");
      void useDesktop.getState().sleep("settings");
    });
    const state = (id: string) => btn(id).dataset.state;
    // §24: one app on screen; the others are open in the background ("minimized").
    expect(state("library")).toBe("focused");
    expect(state("downloader")).toBe("minimized");
    expect(state("stems")).toBe("minimized");
    return vi.waitFor(() => expect(state("settings")).toBe("asleep")).then(() => {
      act(() => useDesktop.getState().focus("downloader"));
      expect(state("downloader")).toBe("focused");
      expect(state("library")).toBe("minimized");
    });
  });

  it("marks an app that lives in its own OS window and focuses that window on click", () => {
    useWindows.setState({ open: ["tool:downloader"] });
    render(<Taskbar />);
    expect(btn("downloader").dataset.state).toBe("popped");
    fireEvent.click(btn("downloader"));
    expect(focusWindow).toHaveBeenCalledWith("tool:downloader");
    expect(useDesktop.getState().windows.downloader).toBeUndefined();
  });

  it("opens or shows the app, and goes Home when it is already on screen", () => {
    render(<Taskbar />);
    fireEvent.click(btn("downloader"));
    expect(useDesktop.getState().windows.downloader).toBeTruthy();
    expect(useDesktop.getState().focused).toBe("downloader");
    act(() => void useDesktop.getState().open("library"));
    fireEvent.click(btn("downloader"));
    expect(useDesktop.getState().focused).toBe("downloader");
    fireEvent.click(btn("downloader"));
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
    expect(useDesktop.getState().focused).toBeNull();
    fireEvent.click(btn("downloader"));
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(false);
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("treats a middle click like a click", () => {
    render(<Taskbar />);
    fireEvent(btn("downloader"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("puts a family's members under one button", () => {
    usePrefs.setState({ pins: ["edit-studio"] });
    render(<Taskbar />);
    expect(apps().map((a) => a.dataset.taskbarApp)).toEqual(["video-studio"]);
    fireEvent.click(btn("video-studio"));
    expect(useDesktop.getState().windows["video-studio"]?.app).toBe("edit-studio");
  });

  it("hands Mod+digit hints to the first nine and is a file drop target", () => {
    render(<Taskbar />);
    expect(btn("library").getAttribute("data-tip-kbd")).toBe("Mod+1");
    expect(btn("downloader").getAttribute("data-tip-kbd")).toBe("Mod+2");
    expect(btn("downloader").id).toBe("tool-drop:downloader");
    expect(btn("downloader").hasAttribute("data-file-drop-target")).toBe(true);
  });
});

describe("Taskbar jobs, badges and dots", () => {
  it("fills the button with the app's aggregate progress", () => {
    render(<Taskbar />);
    expect(btn("downloader").getAttribute("data-jobs")).toBeNull();
    act(() => setJobs([job("a", "downloader", JobStatus.JobRunning, 0.5), job("b", "downloader", JobStatus.JobQueued, 0), job("q", "downloader", JobStatus.JobRunning, 0.9, { quiet: true })]));
    expect(btn("downloader").getAttribute("data-jobs")).toBe("2");
    expect(btn("downloader").style.getPropertyValue("--fill")).toBe("25%");
    expect(btn("library").getAttribute("data-jobs")).toBeNull();
  });

  it("an indeterminate job shows the stripe instead of a fill", () => {
    render(<Taskbar />);
    act(() => setJobs([job("a", "downloader", JobStatus.JobRunning, -1)]));
    expect(btn("downloader").style.getPropertyValue("--fill")).toBe("");
    expect(btn("downloader").className).toMatch(/indeterminate/);
  });

  it("badges Pipelines with the cells waiting for you and Foundry with its items", () => {
    usePrefs.setState({ pins: ["pipelines", "foundry"] });
    needs.list = [{}, {}, {}];
    render(<Taskbar />);
    expect(within(btn("pipelines")).getByText("3")).toBeTruthy();
    expect(btn("pipelines").getAttribute("aria-label")).toMatch(/3 waiting for you/);
    expect(within(btn("foundry")).queryByTestId("badge-foundry")).toBeNull();
    act(() => useFoundry.getState().setStatus({ ...EMPTY_STATUS, needsYou: 2 }));
    expect(within(btn("foundry")).getByTestId("badge-foundry").textContent).toBe("2");
  });

  it("opens Pipelines on what's waiting for you", async () => {
    const { usePipelines } = await import("@/state/pipelines");
    usePipelines.getState().setTab("pipelines");
    usePrefs.setState({ pins: ["pipelines"] });
    const m = await import("@/state/pipelines");
    const spy = vi.spyOn(m, "waitingCells").mockReturnValue([{}] as never);
    render(<Taskbar />);
    fireEvent.click(btn("pipelines"));
    spy.mockRestore();
    expect(useDesktop.getState().focused).toBe("pipelines");
  });

  it("shows a red dot for a failed job until its window is focused", () => {
    render(<Taskbar />);
    act(() => {
      useDesktop.getState().open("downloader");
      useDesktop.getState().open("library");
      setJobs([job("f", "downloader", JobStatus.JobFailed)]);
    });
    expect(within(btn("downloader")).getByTestId("failed-dot")).toBeTruthy();
    expect(within(btn("library")).queryByTestId("failed-dot")).toBeNull();
    act(() => useDesktop.getState().focus("downloader"));
    expect(within(btn("downloader")).queryByTestId("failed-dot")).toBeNull();
    expect(useUI.getState().seenFailed).toEqual(["f"]);
  });

  it("puts the Focus and receiving indicators on their buttons", () => {
    usePrefs.setState({ pins: ["focus", "lan-share"] });
    render(<Taskbar />);
    expect(screen.queryByTestId("focus-indicator")).toBeNull();
    expect(screen.queryByTestId("receiving-indicator")).toBeNull();
    act(() => {
      useFocus.setState({
        state: {
          ...EMPTY_FOCUS_STATE,
          session: {
            id: "s", profile: { id: "p", name: "W", rules: [], createdAt: 0, updatedAt: 0 }, always: [], extra: [], launched: [],
            strength: "firm", onStart: "close", startedAt: 1, endsAt: Date.now() + 60_000, endedAt: 0, endReason: "", runId: "", stepId: "", dryRun: false, blocked: 0,
          } as never,
        },
      });
      useLanShare.setState({ state: { ...EMPTY_LAN_STATE, listening: true } });
    });
    expect(within(btn("focus")).getByTestId("focus-indicator")).toBeTruthy();
    expect(within(btn("lan-share")).getByTestId("receiving-indicator")).toBeTruthy();
    // And the status area says so too.
    expect(screen.getByTestId("focus-pill")).toBeTruthy();
    expect(screen.getByTestId("receiving-status")).toBeTruthy();
  });
});

describe("Taskbar preview and jump list", () => {
  it("shows the preview card after 500 ms with live jobs and Cancel", () => {
    vi.useFakeTimers();
    act(() => {
      useDesktop.getState().open("downloader");
      setJobs([job("a", "downloader", JobStatus.JobRunning, 0.3, { title: "Big video" })]);
    });
    render(<Taskbar />);
    const slot = btn("downloader").parentElement!;
    fireEvent.pointerEnter(slot);
    act(() => void vi.advanceTimersByTime(400));
    expect(screen.queryByTestId("taskbar-preview")).toBeNull();
    act(() => void vi.advanceTimersByTime(150));
    const card = screen.getByTestId("taskbar-preview");
    expect(within(card).getByText("Big video")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Cancel job" })).toBeTruthy();
    fireEvent.pointerLeave(slot);
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.queryByTestId("taskbar-preview")).toBeNull();
  });

  it("says when an app is asleep", async () => {
    render(<Taskbar />);
    act(() => void useDesktop.getState().open("downloader"));
    await act(async () => void (await useDesktop.getState().sleep("downloader")));
    vi.useFakeTimers();
    fireEvent.pointerEnter(btn("downloader").parentElement!);
    act(() => void vi.advanceTimersByTime(600));
    expect(within(screen.getByTestId("taskbar-preview")).getByText("Asleep")).toBeTruthy();
  });

  it("opens a jump list that pins, unpins, adds to the desktop and closes", async () => {
    render(<Taskbar />);
    act(() => void useDesktop.getState().open("downloader"));
    fireEvent.contextMenu(btn("downloader"));
    const menu = screen.getByRole("menu", { name: /jump list/ });
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Unpin from taskbar/ }));
    expect(usePrefs.getState().pins).toEqual(["library"]);
    fireEvent.contextMenu(btn("downloader"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Pin to taskbar/ }));
    expect(usePrefs.getState().pins).toEqual(["library", "downloader"]);
    fireEvent.contextMenu(btn("downloader"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Add to desktop/ }));
    expect(usePrefs.getState().shortcuts).toEqual([{ kind: "tool", id: "downloader", label: "", col: 0, row: 0 }]);
    fireEvent.contextMenu(btn("downloader"));
    expect(screen.getByRole("menuitem", { name: /Add to desktop/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: /^Close/ }));
    await vi.waitFor(() => expect(useDesktop.getState().windows.downloader).toBeUndefined());
  });

  it("offers Close and Pop out only for a running app", () => {
    render(<Taskbar />);
    fireEvent.contextMenu(btn("downloader"));
    expect(screen.queryByRole("menuitem", { name: /^Close/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Pop out/ })).toBeNull();
  });
});

describe("Taskbar drag and drop", () => {
  const dropOf = (types: Record<string, string>) => ({ dataTransfer: { types: Object.keys(types), getData: (k: string) => types[k] ?? "" } });

  it("pins a tool dropped on a button before it, and reorders pinned ones", () => {
    render(<Taskbar />);
    fireEvent.drop(btn("library"), dropOf({ [TOOL_MIME]: "stems" }));
    expect(usePrefs.getState().pins).toEqual(["stems", "library", "downloader"]);
    fireEvent.drop(btn("stems"), dropOf({ [TOOL_MIME]: "downloader" }));
    expect(usePrefs.getState().pins).toEqual(["downloader", "stems", "library"]);
  });

  it("brings a window up when files hover its button for 600 ms", () => {
    vi.useFakeTimers();
    render(<Taskbar />);
    fireEvent.dragEnter(btn("downloader"), dropOf({ Files: "" }));
    act(() => void vi.advanceTimersByTime(500));
    expect(useDesktop.getState().windows.downloader).toBeUndefined();
    act(() => void vi.advanceTimersByTime(150));
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("doesn't bring it up when the drag leaves first", () => {
    vi.useFakeTimers();
    render(<Taskbar />);
    fireEvent.dragEnter(btn("downloader"), dropOf({ Files: "" }));
    fireEvent.dragLeave(btn("downloader"));
    act(() => void vi.advanceTimersByTime(1000));
    expect(useDesktop.getState().windows.downloader).toBeUndefined();
  });

  it("shows the desktop when files hover the sliver for 600 ms", () => {
    vi.useFakeTimers();
    act(() => void useDesktop.getState().open("downloader"));
    render(<Taskbar />);
    fireEvent.dragEnter(screen.getByTestId("show-desktop"), dropOf({ Files: "" }));
    act(() => void vi.advanceTimersByTime(650));
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
  });
});

describe("Taskbar never wraps", () => {
  it("drops the labels first, then moves the rest into a ⋯ menu", () => {
    usePrefs.setState({ pins: ["library", "downloader", "stems", "pipelines", "foundry", "focus"] });
    act(() => void useDesktop.getState().open("downloader"));
    fit.width = 600;
    const { rerender } = render(<Taskbar />);
    expect(btn("downloader").textContent).toContain("Downloader");
    fit.width = 6 * 46;
    rerender(<Taskbar />);
    expect(btn("downloader").textContent).not.toContain("Downloader");
    expect(apps()).toHaveLength(6);
    fit.width = 3 * 46 + 44;
    rerender(<Taskbar />);
    expect(apps()).toHaveLength(3);
    const more = screen.getByRole("button", { name: "3 more apps" });
    fireEvent.click(more);
    const menu = screen.getByRole("menu", { name: "More apps" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Focus" }));
    expect(useDesktop.getState().focused).toBe("focus");
  });
});

describe("Taskbar status area", () => {
  it("counts running and queued jobs and toggles Activity", () => {
    render(<Taskbar />);
    expect(screen.queryByTestId("jobs-count")).toBeNull();
    act(() => setJobs([job("a", "downloader", JobStatus.JobRunning, 0.5), job("b", "stems", JobStatus.JobQueued)]));
    expect(screen.getByTestId("jobs-count").textContent).toBe("2");
    const jobs = screen.getByTestId("jobs-status");
    fireEvent.click(jobs);
    expect(useUI.getState().trayOpen).toBe(true);
    expect(screen.getByRole("dialog", { name: "Activity" })).toBeTruthy();
    fireEvent.click(jobs);
    expect(useUI.getState().trayOpen).toBe(false);
  });

  it("shows clipboard recording only while it records", () => {
    render(<Taskbar />);
    expect(screen.queryByTestId("clipboard-status")).toBeNull();
    act(() => useShell.setState({ clipboard: { recording: true, paused: false, error: "" } }));
    fireEvent.click(screen.getByTestId("clipboard-status"));
    expect(useDesktop.getState().focused).toBe("clipboard");
  });

  it("shows the workspace chip only outside Personal", () => {
    const info = (over: Partial<WorkspaceInfo>): WorkspaceInfo =>
      ({ id: "personal", name: "Personal", kind: WorkspaceKind.KindPersonal, root: "", baseline: "", present: false, keep: [], exclude: [], stripLocation: false, created: 0, current: true, missing: false, ...over }) as WorkspaceInfo;
    useWorkspace.setState({ current: info({}), list: [info({})] });
    const { unmount } = render(<Taskbar />);
    expect(screen.queryByTestId("workspace-chip")).toBeNull();
    unmount();
    const demo = info({ id: "d", name: "Demo", kind: WorkspaceKind.KindDemo });
    useWorkspace.setState({ current: demo, list: [demo] });
    render(<Taskbar />);
    expect(screen.getByTestId("workspace-chip").textContent).toContain("Demo");
  });

  it("offers Today only when the widget column is hidden or covered", () => {
    render(<Taskbar />);
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    act(() => useDesktop.getState().setArea({ w: 1100, h: 700 }, { w: 1100, h: 744 }));
    const today = screen.getByRole("button", { name: "Today" });
    fireEvent.click(today);
    expect(screen.getByRole("dialog", { name: "Today" })).toBeTruthy();
    act(() => useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 }));
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Today" })).toBeNull();
    // A maximised focused window covers the column even on a wide desktop.
    act(() => {
      useDesktop.getState().open("downloader");
      useDesktop.getState().toggleMaximize("downloader");
    });
    expect(screen.getByRole("button", { name: "Today" })).toBeTruthy();
  });

  it("the Start button toggles Start", () => {
    render(<Taskbar />);
    fireEvent.click(screen.getByTestId("start-button"));
    expect(useUI.getState().paletteOpen).toBe(true);
    fireEvent.click(screen.getByTestId("start-button"));
    expect(useUI.getState().paletteOpen).toBe(false);
  });

  it("moves between the buttons with the arrow keys (one tab stop)", () => {
    render(<Taskbar />);
    const stops = Array.from(document.querySelectorAll<HTMLElement>("[data-roving]"));
    expect(stops.filter((s) => s.tabIndex === 0)).toHaveLength(1);
    stops[0]!.focus();
    fireEvent.keyDown(stops[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(stops[1]);
    expect(stops[1]!.tabIndex).toBe(0);
    expect(stops[0]!.tabIndex).toBe(-1);
    fireEvent.keyDown(stops[1]!, { key: "End" });
    expect(document.activeElement).toBe(stops[stops.length - 1]);
  });
});

describe("Taskbar auto-hide", () => {
  it("hides per the setting and comes back for the edge, Start, Activity and a toast with an action", () => {
    usePrefs.setState({ autoHide: "always" });
    render(<Taskbar />);
    const root = () => document.querySelector<HTMLElement>('[data-region="taskbar"]')!;
    expect(root().dataset.hidden).toBe("true");
    fireEvent.pointerEnter(root());
    expect(root().dataset.hidden).toBeUndefined();
    fireEvent.pointerLeave(root());
    act(() => void useUI.getState().setPaletteOpen(true));
    expect(root().dataset.hidden).toBeUndefined();
    act(() => void useUI.getState().setPaletteOpen(false));
    vi.useFakeTimers();
    fireEvent.pointerEnter(root());
    fireEvent.pointerLeave(root());
    act(() => void vi.advanceTimersByTime(400));
    expect(root().dataset.hidden).toBe("true");
    act(() => void toast({ title: "Saved", action: { label: "Reveal", onClick: () => undefined } }));
    expect(root().dataset.hidden).toBeUndefined();
  });

  it("a full-screen window always hides it", () => {
    render(<Taskbar />);
    act(() => {
      useDesktop.getState().open("downloader");
      useDesktop.getState().setMode("downloader", "fullscreen");
    });
    expect(document.querySelector<HTMLElement>('[data-region="taskbar"]')!.dataset.hidden).toBe("true");
  });
});
