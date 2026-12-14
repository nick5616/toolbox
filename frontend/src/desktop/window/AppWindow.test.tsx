import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));
const openLibrary = vi.hoisted(() => vi.fn());
vi.mock("@/lib/openLibrary", () => ({ openLibrary }));
vi.mock("./AppContent", async () => {
  const { ToolHeader } = await import("@/components");
  return {
    AppContent: ({ app }: { app: string }) => (
      <div data-testid="tool">
        <ToolHeader>
          <span>HEADER for {app}</span>
        </ToolHeader>
        tool body
      </div>
    ),
  };
});
vi.mock("@/shell/PipelineBanner", () => ({ PipelineBanner: () => null }));
vi.mock("@/shell/ConstituentDrawer", () => ({ ConstituentDrawer: () => null }));
vi.mock("@/shell/CompositionBar", () => ({ CompositionBar: () => <span data-testid="chips" /> }));

import { useModules } from "@/state/modules";
import type { ModuleView } from "@/state/modules";
import { useDesktop } from "../store";
import { AppWindow } from "./AppWindow";
import { useSnapLayouts } from "./snapLayouts";

function mod(id: string, extra: Partial<ModuleView> = {}): ModuleView {
  return { id, name: id === "downloader" ? "Downloader" : id, icon: "box", hidden: false, ...extra } as ModuleView;
}

const initial = useDesktop.getState();

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  useDesktop.setState({ ...initial, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {}, lastModes: {}, closeRequest: null, interacting: null }, true);
  useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
  const list = [mod("downloader"), mod("paint")];
  useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
  openLibrary.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.removeAttribute("data-wm-interacting");
});

function open(app = "downloader") {
  useDesktop.getState().open(app);
  const order = useDesktop.getState().order;
  return render(
    <>
      {order.map((id, i) => (
        <AppWindow key={id} id={id} index={i} />
      ))}
    </>,
  );
}

const frame = (id = "downloader") => document.querySelector<HTMLElement>(`[data-window="${id}"]`)!;
const pointer = (type: string, x: number, y: number, extra: MouseEventInit = {}) => new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...extra });

describe("the frame", () => {
  it("is a non-modal dialog named by its title, with the window data attributes", () => {
    open();
    const f = frame();
    expect(f.getAttribute("role")).toBe("dialog");
    expect(f.getAttribute("aria-modal")).toBe("false");
    expect(f.dataset.app).toBe("downloader");
    const label = document.getElementById(f.getAttribute("aria-labelledby") ?? "");
    expect(label?.textContent).toContain("Downloader");
    const content = f.querySelector("[data-window-content]");
    expect(content?.getAttribute("data-window-content")).toBe("downloader");
    expect(content?.hasAttribute("data-file-drop-target")).toBe(true);
    expect(f.dataset.active).toBe("true");
  });

  it("puts the tool's header in the title bar slot", () => {
    open();
    const slot = within(frame()).getByTestId("header-slot");
    expect(within(slot).getByText("HEADER for downloader")).toBeTruthy();
  });

  it("shows the document name and unsaved mark in the title", () => {
    open();
    act(() => useDesktop.getState().setDoc("downloader", { name: "Fox sketch", dirty: true }));
    const title = frame().querySelector("h2")!;
    expect(title.textContent).toContain("Downloader");
    expect(title.textContent).toContain("Fox sketch");
    expect(within(title).getByRole("img", { name: "unsaved changes" })).toBeTruthy();
  });

  it("sets --win-inset on the frame for full-cover overlays", () => {
    open();
    expect(frame().style.getPropertyValue("--win-inset")).toMatch(/^-?\d+px -?\d+px -?\d+px -?\d+px$/);
  });

  it("hides the title bar in full screen and the header renders inline", () => {
    open();
    act(() => useDesktop.getState().setMode("downloader", "fullscreen"));
    expect(within(frame()).queryByTestId("header-slot")).toBeNull();
    expect(screen.getByText("HEADER for downloader")).toBeTruthy();
    expect(frame().querySelector("[data-resize]")).toBeNull();
  });

  it("draws inactive windows without data-active", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().open("paint");
    render(
      <>
        {useDesktop.getState().order.map((id, i) => (
          <AppWindow key={id} id={id} index={i} />
        ))}
      </>,
    );
    expect(frame("paint").dataset.active).toBe("true");
    expect(frame("downloader").dataset.active).toBeUndefined();
  });

  it("stacks by order", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().open("paint");
    render(
      <>
        {useDesktop.getState().order.map((id, i) => (
          <AppWindow key={id} id={id} index={i} />
        ))}
      </>,
    );
    expect(Number(frame("paint").style.zIndex)).toBe(Number(frame("downloader").style.zIndex) + 1);
  });
});

describe("controls", () => {
  it("minimise, maximise/restore and close call the store", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Maximise" }));
    expect(useDesktop.getState().windows.downloader?.mode).toBe("maximized");
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(useDesktop.getState().windows.downloader?.mode).toBe("normal");
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
    act(() => useDesktop.getState().focus("downloader"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(useDesktop.getState().windows.downloader).toBeUndefined());
  });

  it("pop out flushes and hands over", () => {
    open();
    const popOut = vi.spyOn(useDesktop.getState(), "popOut");
    fireEvent.click(screen.getByRole("button", { name: "Pop out" }));
    expect(popOut).toHaveBeenCalledWith("downloader");
  });

  it("double-clicking the title bar maximises", () => {
    open();
    fireEvent.doubleClick(frame().querySelector("header")!);
    expect(useDesktop.getState().windows.downloader?.mode).toBe("maximized");
  });

  it("closing a window whose tool holds it awake asks first, naming the reason", async () => {
    open();
    act(() => useDesktop.getState().holdAwake("downloader", "rec", "Recording a sound"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useDesktop.getState().windows.downloader).toBeDefined();
    const dialog = await screen.findByText("Recording a sound");
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useDesktop.getState().windows.downloader).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close anyway" }));
    await vi.waitFor(() => expect(useDesktop.getState().windows.downloader).toBeUndefined());
  });
});

describe("app menu", () => {
  const menu = () => screen.getByRole("button", { name: "Downloader menu" });

  it("lists the standard items and runs them", () => {
    open();
    fireEvent.click(menu());
    for (const name of ["Pin to taskbar", "Add to desktop", "Show in Library", "Pop out into its own window", "Full screen", "Sleep", "Close"]) {
      expect(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("menuitem", { name: "Show in Library" }));
    expect(openLibrary).toHaveBeenCalledWith({ moduleId: "downloader" });
    fireEvent.click(menu());
    fireEvent.click(screen.getByRole("menuitem", { name: /^Full screen/ }));
    expect(useDesktop.getState().windows.downloader?.mode).toBe("fullscreen");
  });

  it("sleep is disabled while a keep-awake holds the window, and says why", () => {
    open();
    act(() => useDesktop.getState().holdAwake("downloader", "rec", "Recording"));
    fireEvent.click(menu());
    const sleep = screen.getByRole("menuitem", { name: "Sleep" });
    expect(sleep.getAttribute("aria-disabled")).toBe("true");
    expect(sleep.getAttribute("data-tip")).toContain("Recording");
  });

  it("shows the family members, the current one checked", () => {
    const list = [mod("video-studio", { name: "Video Editor" }), mod("edit-studio", { name: "Edit Studio", base: "video-studio" } as Partial<ModuleView>)];
    useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
    useDesktop.getState().open("edit-studio");
    render(<AppWindow id="video-studio" index={0} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Studio menu" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Edit Studio" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Video Editor" }));
    expect(useDesktop.getState().windows["video-studio"]?.app).toBe("video-studio");
  });
});

describe("snap layouts", () => {
  it("opens for the window and a click places it", () => {
    open();
    act(() => useSnapLayouts.getState().show("downloader", true));
    fireEvent.click(screen.getByRole("button", { name: "Right half" }));
    expect(useDesktop.getState().windows.downloader?.snap).toBe("right");
    expect(useSnapLayouts.getState().openFor).toBeNull();
  });
});

describe("sleeping", () => {
  it("shows the card and wakes on a click", async () => {
    open();
    useDesktop.getState().setDoc("downloader", { name: "Fox sketch", dirty: false });
    await act(async () => {
      await useDesktop.getState().sleep("downloader");
    });
    expect(screen.queryByTestId("tool")).toBeNull();
    const card = screen.getByRole("button", { name: /is asleep/ });
    expect(card.textContent).toContain("Fox sketch");
    expect(card.textContent).toMatch(/Asleep since \d\d:\d\d · Click to wake/);
    fireEvent.click(card);
    expect(useDesktop.getState().windows.downloader?.awake).toBe(true);
    expect(screen.getByTestId("tool")).toBeTruthy();
  });
});

describe("focus", () => {
  it("a press on an unfocused window focuses it in the capture phase, and a focused one writes nothing", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().open("paint");
    render(
      <>
        {useDesktop.getState().order.map((id, i) => (
          <AppWindow key={id} id={id} index={i} />
        ))}
      </>,
    );
    fireEvent.pointerDown(frame("downloader"));
    expect(useDesktop.getState().focused).toBe("downloader");
    expect(useDesktop.getState().order).toEqual(["paint", "downloader"]);
    const before = useDesktop.getState();
    fireEvent.pointerDown(frame("downloader"));
    expect(useDesktop.getState()).toBe(before);
  });

  it("DOM focus returns to the element that had it when the window is focused again", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().open("paint");
    render(
      <>
        {useDesktop.getState().order.map((id, i) => (
          <AppWindow key={id} id={id} index={i} />
        ))}
      </>,
    );
    const input = document.createElement("input");
    frame("downloader").querySelector("[data-window-content]")!.appendChild(input);
    act(() => useDesktop.getState().focus("downloader"));
    input.focus();
    expect(document.activeElement).toBe(input);
    act(() => useDesktop.getState().focus("paint"));
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => useDesktop.getState().focus("downloader"));
    expect(document.activeElement).toBe(input);
  });
});

describe("drag and resize", () => {
  const header = () => frame().querySelector("header")!;

  it("drags 1:1 with direct style writes and commits on release", () => {
    open();
    const start = useDesktop.getState().windows.downloader!.frame;
    fireEvent(header(), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 600, 70));
    expect(document.body.hasAttribute("data-wm-interacting")).toBe(true);
    expect(useDesktop.getState().interacting).toBe("downloader");
    expect(frame().style.left).toBe(`${start.x + 100}px`);
    expect(frame().style.top).toBe(`${start.y + 50}px`);
    // Nothing is committed to the store mid-drag.
    expect(useDesktop.getState().windows.downloader?.frame).toEqual(start);
    fireEvent(header(), pointer("pointerup", 600, 70));
    expect(useDesktop.getState().windows.downloader?.frame).toEqual({ ...start, x: start.x + 100, y: start.y + 50 });
    expect(useDesktop.getState().interacting).toBeNull();
    expect(document.body.hasAttribute("data-wm-interacting")).toBe(false);
  });

  it("a click without movement doesn't move or commit anything", () => {
    open();
    const before = useDesktop.getState().windows.downloader;
    fireEvent(header(), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 501, 21));
    fireEvent(header(), pointer("pointerup", 501, 21));
    expect(useDesktop.getState().windows.downloader).toBe(before);
  });

  it("controls in the title bar don't start a drag", () => {
    open();
    fireEvent(screen.getByRole("button", { name: "Minimise" }), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 700, 90));
    expect(document.body.hasAttribute("data-wm-interacting")).toBe(false);
  });

  it("dragging to the left edge snaps to the left half, with a preview while over it", () => {
    open();
    fireEvent(header(), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 3, 450));
    expect(document.querySelector("[data-snap-preview]")).not.toBeNull();
    fireEvent(header(), pointer("pointerup", 3, 450));
    expect(useDesktop.getState().windows.downloader?.snap).toBe("left");
    expect(document.querySelector("[data-snap-preview]")).toBeNull();
  });

  it("dragging to the top edge maximises", () => {
    open();
    fireEvent(header(), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 800, 2));
    fireEvent(header(), pointer("pointerup", 800, 2));
    expect(useDesktop.getState().windows.downloader?.mode).toBe("maximized");
  });

  it("dragging a maximised window restores it under the pointer", () => {
    open();
    act(() => useDesktop.getState().toggleMaximize("downloader"));
    const normal = useDesktop.getState().windows.downloader!.frame;
    fireEvent(header(), pointer("pointerdown", 800, 20));
    fireEvent(header(), pointer("pointermove", 800, 120));
    const w = useDesktop.getState().windows.downloader!;
    expect(w.mode).toBe("normal");
    expect(w.frame.w).toBe(normal.w);
    // grabbed at half the width: half the restored window is on each side of the pointer
    expect(Math.abs(w.frame.x + w.frame.w / 2 - 800)).toBeLessThanOrEqual(1);
    fireEvent(header(), pointer("pointerup", 800, 120));
    expect(useDesktop.getState().interacting).toBeNull();
  });

  it("holding Alt turns the magnet off", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().commitFrame("downloader", { x: 100, y: 100, w: 900, h: 600 });
    render(<AppWindow id="downloader" index={0} />);
    // dragging to x = 4 would pull the left edge to 0 with the magnet
    fireEvent(header(), pointer("pointerdown", 500, 20, { altKey: true }));
    fireEvent(header(), pointer("pointermove", 404, 20, { altKey: true }));
    fireEvent(header(), pointer("pointerup", 404, 20, { altKey: true }));
    expect(useDesktop.getState().windows.downloader?.frame.x).toBe(4);
  });

  it("the magnet pulls an edge within 8 px to the desktop's edge", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().commitFrame("downloader", { x: 100, y: 100, w: 900, h: 600 });
    render(<AppWindow id="downloader" index={0} />);
    fireEvent(header(), pointer("pointerdown", 500, 20));
    fireEvent(header(), pointer("pointermove", 404, 20));
    fireEvent(header(), pointer("pointerup", 404, 20));
    expect(useDesktop.getState().windows.downloader?.frame.x).toBe(0);
  });

  it("resizes from a handle, respects the minimum, and commits on release", () => {
    open();
    const start = useDesktop.getState().windows.downloader!.frame;
    const handle = frame().querySelector<HTMLElement>('[data-resize="e"]')!;
    fireEvent(handle, pointer("pointerdown", 1000, 300));
    fireEvent(handle, pointer("pointermove", 1000 - 5000, 300, {}));
    expect(frame().style.width).toBe("900px"); // the app's minimum
    fireEvent(handle, pointer("pointermove", 1100, 300));
    expect(frame().style.width).toBe(`${start.w + 100}px`);
    fireEvent(handle, pointer("pointerup", 1100, 300));
    expect(useDesktop.getState().windows.downloader?.frame).toMatchObject({ x: start.x, w: start.w + 100 });
  });

  it("has eight handles on a normal window and none when maximised or snapped", () => {
    open();
    expect(frame().querySelectorAll("[data-resize]")).toHaveLength(8);
    act(() => useDesktop.getState().toggleMaximize("downloader"));
    expect(frame().querySelectorAll("[data-resize]")).toHaveLength(0);
    act(() => useDesktop.getState().snap("downloader", "left"));
    expect(frame().querySelectorAll("[data-resize]")).toHaveLength(0);
  });
});
