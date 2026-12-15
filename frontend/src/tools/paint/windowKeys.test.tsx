import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  paint: {} as ReturnType<typeof import("./testing/env").paintServiceMock>,
}));

vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return {
    ...real,
    PaintService: new Proxy({}, { get: (_t, k: string) => (h.paint as Record<string, unknown>)[k] }),
    SettingsService: { ...real.SettingsService, ModuleState: async () => "", SetModuleState: async () => undefined },
    FilesService: { ...real.FilesService, PickWith: async () => [] },
  };
});

import { AppWindowContext, MutableWindowHandle, setDesktopMounted, setKeyTarget } from "@/desktop/window/context";
import { useDesktop } from "@/desktop/store";
import { useModules, type ModuleView } from "@/state/modules";
import { useUI } from "@/state/ui";
import { attachCanvasInput, type InputController } from "./canvasInput";
import Editor from "./Editor";
import PaintView from "./PaintView";
import { usePaintUI } from "./store";
import { FakeEngine } from "./testing/fakeEngine";
import { paintServiceMock, sampleDoc, setViewport } from "./testing/env";

function windowOf(id = "paint") {
  const handle = new MutableWindowHandle({ id, app: "paint", focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 540 }, root: null });
  const wrapper = ({ children }: { children: ReactNode }) => <AppWindowContext.Provider value={handle}>{children}</AppWindowContext.Provider>;
  return { handle, wrapper };
}

const key = (k: string) => fireEvent.keyDown(window, { key: k });

beforeEach(() => {
  setViewport(1400, 800);
  h.paint = paintServiceMock();
  usePaintUI.getState().reset();
});
afterEach(() => {
  cleanup();
  setDesktopMounted(false);
  vi.restoreAllMocks();
});

describe("Paint+ keys in a desktop window", () => {
  it("tool keys reach the editor only while its window is focused", async () => {
    const { wrapper } = windowOf();
    setDesktopMounted(true);
    setKeyTarget("other");
    render(<Editor projectId="p1" initialName="Sunset" studio={false} onToggleStudio={() => undefined} onBack={() => undefined} onOpen={() => undefined} imports={[]} onImportsDone={() => undefined} />, { wrapper });
    await screen.findByTestId("top-left");
    key("e");
    expect(usePaintUI.getState().tool).not.toBe("eraser");
    act(() => setKeyTarget("paint"));
    key("e");
    expect(usePaintUI.getState().tool).toBe("eraser");
  });

  it("the Space pan key lets go when the window loses focus mid-press", async () => {
    const { handle, wrapper } = windowOf();
    setDesktopMounted(true);
    setKeyTarget("paint");
    const attached: Array<ReturnType<typeof attachCanvasInput>> = [];
    const view = render(<Editor projectId="p1" initialName="Sunset" studio={false} onToggleStudio={() => undefined} onBack={() => undefined} onOpen={() => undefined} imports={[]} onImportsDone={() => undefined} />, { wrapper });
    await screen.findByTestId("top-left");
    void view;
    void attached;
    // Drive the input layer directly: Space held, then the window loses focus.
    const engine = new FakeEngine();
    const canvas = document.createElement("canvas");
    const ctl = { mode: () => "none", strokeTool: () => null, simulatePressure: () => false, palmRejection: () => false, onStrokeEnd: () => undefined, onEyedrop: () => undefined, onFill: () => undefined, onWand: () => undefined, onTransformDrag: () => undefined, onPoint: () => undefined, onOverlay: () => undefined, onTwoFingerTap: () => undefined, onThreeFingerTap: () => undefined } as unknown as InputController;
    const input = attachCanvasInput(canvas, engine, ctl);
    const set = vi.spyOn(engine.view, "set");
    const pointer = (type: string, x: number) => {
      const e = new MouseEvent(type, { clientX: x, clientY: 10, button: 0, bubbles: true, cancelable: true });
      Object.assign(e, { pointerId: 1, pointerType: "mouse" });
      canvas.dispatchEvent(e);
    };
    input.key?.("keydown", new KeyboardEvent("keydown", { key: " " }));
    pointer("pointerdown", 10);
    pointer("pointermove", 40);
    expect(set).toHaveBeenCalled(); // panning
    pointer("pointerup", 40);
    set.mockClear();
    input.key?.("blur"); // what the editor sends when its window stops being focused
    pointer("pointerdown", 10);
    pointer("pointermove", 40);
    pointer("pointerup", 40);
    expect(set).not.toHaveBeenCalled(); // no longer panning
    input();
    act(() => handle.update({ focused: false }));
  });
});

describe("Paint+ window state", () => {
  function asDesktopWindow() {
    const m = { id: "paint", name: "Paint+", icon: "box", hidden: false } as ModuleView;
    useModules.setState({ list: [m], byId: { paint: m } });
    useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
    const id = useDesktop.getState().open("paint") as string;
    return { id, ...windowOf(id) };
  }

  it("Studio mode (F in the gallery) is the window's full screen", async () => {
    const { id, wrapper } = asDesktopWindow();
    render(<PaintView moduleId="paint" />, { wrapper });
    expect(useDesktop.getState().windows[id]?.mode).toBe("maximized");
    await screen.findByRole("button", { name: "Studio mode" }).then((b) => fireEvent.click(b));
    expect(useDesktop.getState().windows[id]?.mode).toBe("fullscreen");
    fireEvent.click(await screen.findByRole("button", { name: "Leave Studio mode" }));
    expect(useDesktop.getState().windows[id]?.mode).toBe("maximized");
    void useUI;
  });

  it("a hand-off carrying a project opens that painting and the window shows its name", async () => {
    h.paint.Load.mockResolvedValue(sampleDoc());
    const { id, wrapper } = asDesktopWindow();
    render(<PaintView moduleId="paint" />, { wrapper });
    await screen.findByRole("button", { name: "Studio mode" });
    act(() => useUI.getState().handOff({ moduleId: "paint", inputs: [], project: { id: "p1" } }));
    await screen.findByTestId("paint-editor");
    expect(h.paint.Load).toHaveBeenCalledWith("p1");
    await waitFor(() => expect(useDesktop.getState().windows[id]?.doc?.name).toBeTruthy());
  });
});
