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
  });

  it("fills the desktop area: no frame to drag or resize (§24)", () => {
    open();
    const f = frame();
    expect(f.style.left).toBe("0px");
    expect(f.style.top).toBe("0px");
    expect(f.style.width).toBe("1600px");
    expect(f.style.height).toBe("900px");
    expect(f.querySelector("[data-resize]")).toBeNull();
    for (const name of ["Minimise", "Maximise", "Restore", "Pop out"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("hides the apps in the background: only the one on screen shows", () => {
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
    expect(frame("paint").style.visibility).toBe("");
    expect(frame("downloader").dataset.active).toBeUndefined();
    expect(frame("downloader").style.visibility).toBe("hidden");
    expect(frame("downloader").getAttribute("aria-hidden")).toBe("true");
  });
});

describe("controls", () => {
  it("Home keeps the app open in the background; Close closes it and goes Home", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(useDesktop.getState().focused).toBeNull();
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
    act(() => useDesktop.getState().focus("downloader"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(useDesktop.getState().windows.downloader).toBeUndefined());
    expect(useDesktop.getState().focused).toBeNull();
  });

  it("the bar has no drag: a double-click or a press changes nothing", () => {
    open();
    const before = useDesktop.getState();
    fireEvent.doubleClick(frame().querySelector("header")!);
    fireEvent.pointerDown(frame().querySelector("header")!);
    expect(useDesktop.getState()).toBe(before);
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
    for (const name of ["Pin to taskbar", "Add to desktop", "Show in Library", "Open in its own OS window", "Full screen", "Sleep", "Close"]) {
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

describe("sleeping", () => {
  it("sleeping the app on screen unmounts the tool and goes Home; opening it again wakes it", async () => {
    open();
    await act(async () => {
      await useDesktop.getState().sleep("downloader");
    });
    expect(screen.queryByTestId("tool")).toBeNull();
    expect(useDesktop.getState().focused).toBeNull();
    act(() => useDesktop.getState().focus("downloader"));
    expect(useDesktop.getState().windows.downloader?.awake).toBe(true);
    expect(screen.getByTestId("tool")).toBeTruthy();
  });
});

describe("focus", () => {
  it("a press inside the app writes nothing to the store (clicks go straight to the tool)", () => {
    open();
    const before = useDesktop.getState();
    fireEvent.pointerDown(frame().querySelector("[data-window-content]")!);
    fireEvent.pointerUp(frame().querySelector("[data-window-content]")!);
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
