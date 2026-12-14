import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import type { ModuleView } from "@/state/modules";
import { jobLine, Switcher } from "./switcher/Switcher";
import { useSwitcher } from "./switcher/switcherStore";
import { useDesktop } from "./store";
import { f6Regions, nextRegion, useDesktopShortcuts, verticalAction } from "./useDesktopShortcuts";
import { useSnapLayouts } from "./window/snapLayouts";

function mod(id: string): ModuleView {
  return { id, name: id.toUpperCase(), icon: "box", hidden: false } as ModuleView;
}

const initial = useDesktop.getState();

function Harness() {
  useDesktopShortcuts();
  return <Switcher />;
}

const key = (k: string, extra: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key: k, ...extra });
const ctrl = { ctrlKey: true } as const;

beforeEach(() => {
  useDesktop.setState({ ...initial, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {}, lastModes: {}, closeRequest: null, interacting: null }, true);
  useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
  const list = ["a", "b", "c"].map(mod);
  useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
  useSwitcher.getState().cancel();
  useSnapLayouts.getState().hide();
  useJobs.setState({ byId: {} });
  document.body.innerHTML = "";
});

afterEach(() => cleanup());

function openAll() {
  for (const id of ["a", "b", "c"]) useDesktop.getState().open(id);
}

describe("verticalAction and F6 helpers", () => {
  it("maximises from normal, restores from maximised or a snap, minimises from normal", () => {
    expect(verticalAction({ mode: "normal", snap: null }, "up")).toBe("maximize");
    expect(verticalAction({ mode: "maximized", snap: null }, "up")).toBeNull();
    expect(verticalAction({ mode: "maximized", snap: null }, "down")).toBe("restore");
    expect(verticalAction({ mode: "normal", snap: "left" }, "down")).toBe("restore");
    expect(verticalAction({ mode: "normal", snap: null }, "down")).toBe("minimize");
    expect(verticalAction({ mode: "fullscreen", snap: null }, "down")).toBeNull();
  });

  it("cycles regions both ways, wrapping", () => {
    const r = ["taskbar", "desktop", "window"] as const;
    expect(nextRegion([...r], "taskbar", 1)).toBe("desktop");
    expect(nextRegion([...r], "window", 1)).toBe("taskbar");
    expect(nextRegion([...r], "taskbar", -1)).toBe("window");
    expect(nextRegion([...r], null, 1)).toBe("taskbar");
    expect(nextRegion([...r], null, -1)).toBe("window");
    expect(nextRegion([], "taskbar", 1)).toBeNull();
  });

  it("only lists the regions that exist", () => {
    expect(f6Regions(null)).toEqual([]);
    document.body.innerHTML = '<div data-region="taskbar"></div><div data-region="desktop"></div>';
    expect(f6Regions(null)).toEqual(["taskbar", "desktop"]);
    expect(f6Regions("a")).toEqual(["taskbar", "desktop", "window"]);
  });
});

describe("window shortcuts", () => {
  it("Mod+M minimises the focused window, Mod+Shift+M brings the last one back", () => {
    render(<Harness />);
    openAll();
    key("m", ctrl);
    expect(useDesktop.getState().windows.c?.minimized).toBe(true);
    expect(useDesktop.getState().focused).toBe("b");
    key("M", { ...ctrl, shiftKey: true });
    expect(useDesktop.getState().windows.c?.minimized).toBe(false);
    expect(useDesktop.getState().focused).toBe("c");
  });

  it("Mod+Alt+arrows maximise, restore, minimise and snap", () => {
    render(<Harness />);
    openAll();
    key("ArrowUp", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.mode).toBe("maximized");
    key("ArrowDown", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.mode).toBe("normal");
    key("ArrowLeft", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.snap).toBe("left");
    key("ArrowLeft", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.snap).toBe("left-two-thirds");
    key("ArrowRight", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.snap).toBeNull();
    key("ArrowDown", { ...ctrl, altKey: true });
    expect(useDesktop.getState().windows.c?.minimized).toBe(true);
  });

  it("Mod+Shift+F toggles full screen; Mod+Backslash shows the desktop and brings the windows back", () => {
    render(<Harness />);
    openAll();
    key("F", { ...ctrl, shiftKey: true });
    expect(useDesktop.getState().windows.c?.mode).toBe("fullscreen");
    key("F", { ...ctrl, shiftKey: true });
    expect(useDesktop.getState().windows.c?.mode).toBe("normal");
    key("\\", ctrl);
    expect(Object.values(useDesktop.getState().windows).every((w) => w.minimized)).toBe(true);
    key("\\", ctrl);
    expect(Object.values(useDesktop.getState().windows).every((w) => !w.minimized)).toBe(true);
  });

  it("Mod+Shift+W closes the focused window (asking first when a keep-awake holds it)", async () => {
    render(<Harness />);
    openAll();
    key("W", { ...ctrl, shiftKey: true });
    await vi.waitFor(() => expect(useDesktop.getState().windows.c).toBeUndefined());
    useDesktop.getState().holdAwake("b", "x", "Recording");
    key("W", { ...ctrl, shiftKey: true });
    expect(useDesktop.getState().closeRequest).toBe("b");
    expect(useDesktop.getState().windows.b).toBeDefined();
  });

  it("Mod+Alt+Z opens the layouts for the focused window", () => {
    render(<Harness />);
    openAll();
    fireEvent.keyDown(window, { key: "Ω", code: "KeyZ", ctrlKey: true, altKey: true });
    expect(useSnapLayouts.getState().openFor).toBe("c");
  });

  it("does nothing with no windows", () => {
    render(<Harness />);
    key("m", ctrl);
    key("W", { ...ctrl, shiftKey: true });
    key("ArrowLeft", { ...ctrl, altKey: true });
    expect(Object.keys(useDesktop.getState().windows)).toEqual([]);
  });

  it("works from inside a text field", () => {
    render(
      <>
        <Harness />
        <input data-testid="field" />
      </>,
    );
    openAll();
    fireEvent.keyDown(screen.getByTestId("field"), { key: "m", ctrlKey: true });
    expect(useDesktop.getState().windows.c?.minimized).toBe(true);
  });

  it("F6 moves keyboard focus between the taskbar, the desktop and the focused window", () => {
    render(<Harness />);
    openAll();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div data-region="taskbar"><button id="tb">t</button></div><div data-region="desktop" tabindex="0" id="dk"></div><div data-window="c"><div data-window-content="c" tabindex="-1" id="wc"></div></div>',
    );
    key("F6");
    expect(document.activeElement?.id).toBe("tb");
    key("F6");
    expect(document.activeElement?.id).toBe("dk");
    key("F6");
    expect(document.activeElement?.id).toBe("wc");
    key("F6");
    expect(document.activeElement?.id).toBe("tb");
    key("F6", { shiftKey: true });
    expect(document.activeElement?.id).toBe("wc");
  });
});

describe("the switcher", () => {
  it("hold Mod, tap ` to move, release Mod to go there (most recent first)", () => {
    render(<Harness />);
    openAll(); // mru: c, b, a
    key("`", { ...ctrl, code: "Backquote" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    key("`", { ...ctrl, code: "Backquote" });
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    fireEvent.keyUp(window, { key: "Control" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(useDesktop.getState().focused).toBe("a");
  });

  it("a single tap goes to the previous window", () => {
    render(<Harness />);
    openAll();
    key("`", { ...ctrl, code: "Backquote" });
    fireEvent.keyUp(window, { key: "Control" });
    expect(useDesktop.getState().focused).toBe("b");
  });

  it("Shift goes the other way, wrapping", () => {
    render(<Harness />);
    openAll();
    key("~", { ...ctrl, shiftKey: true, code: "Backquote" });
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    fireEvent.keyUp(window, { key: "Control" });
    expect(useDesktop.getState().focused).toBe("a");
  });

  it("Escape cancels", () => {
    render(<Harness />);
    openAll();
    key("`", { ...ctrl, code: "Backquote" });
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(useDesktop.getState().focused).toBe("c");
  });

  it("wakes and un-minimises the window it goes to", () => {
    render(<Harness />);
    openAll();
    act(() => useDesktop.getState().minimize("b"));
    key("`", { ...ctrl, code: "Backquote" });
    fireEvent.keyUp(window, { key: "Control" });
    expect(useDesktop.getState().windows.b?.minimized).toBe(false);
    expect(useDesktop.getState().focused).toBe("b");
  });

  it("opened from a menu it stays until a card is clicked", () => {
    render(<Harness />);
    openAll();
    act(() => useSwitcher.getState().start(1, true));
    fireEvent.keyUp(window, { key: "Control" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("option")[2]!);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(useDesktop.getState().focused).toBe("a");
  });

  it("cards show the window's document and state", () => {
    render(<Harness />);
    openAll();
    act(() => {
      useDesktop.getState().setDoc("b", { name: "Fox sketch", dirty: true });
      useDesktop.getState().minimize("b");
    });
    act(() => useSwitcher.getState().start(1));
    const card = screen.getAllByRole("option").find((o) => o.textContent?.includes("Fox sketch"))!;
    expect(card.textContent).toContain("Fox sketch •");
    expect(card.textContent).toContain("Minimised");
  });

  it("describes live jobs in one line", () => {
    expect(jobLine([])).toBe("");
    expect(jobLine([{ title: "Exporting", progress: 0.42 }])).toBe("Exporting · 42%");
    expect(jobLine([{ title: "Exporting", progress: -1 }])).toBe("Exporting");
    expect(jobLine([{ title: "a", progress: 0 }, { title: "b", progress: 0 }])).toBe("2 jobs running");
  });

  it("has nothing to switch between with no windows", () => {
    render(<Harness />);
    key("`", { ...ctrl, code: "Backquote" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
