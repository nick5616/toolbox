import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { useModules } from "@/state/modules";
import type { ModuleView } from "@/state/modules";
import { isWindowVisible, useDesktop } from "./store";
import { getKeyTarget } from "./window/context";

function mod(id: string, extra: Partial<ModuleView> = {}): ModuleView {
  return { id, name: id, icon: "box", hidden: false, ...extra } as ModuleView;
}

const initial = useDesktop.getState();

beforeEach(() => {
  useDesktop.setState({ ...initial, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {} }, true);
  useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
  const list = [mod("downloader"), mod("paint"), mod("video-studio"), mod("edit-studio", { base: "video-studio" } as Partial<ModuleView>), mod("secret", { hidden: true })];
  useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
});

describe("desktop store", () => {
  it("opens apps as windows, focused, in front, and refuses unknown or hidden ones", () => {
    const d = useDesktop.getState();
    expect(d.open("downloader")).toBe("downloader");
    expect(d.open("paint")).toBe("paint");
    expect(d.open("secret")).toBeNull();
    expect(d.open("nope")).toBeNull();
    const s = useDesktop.getState();
    expect(s.order).toEqual(["downloader", "paint"]);
    expect(s.focused).toBe("paint");
    expect(getKeyTarget()).toBe("paint");
    expect(s.windows.paint?.awake).toBe(true);
  });

  it("puts a shared-store family in one window", () => {
    const d = useDesktop.getState();
    expect(d.open("edit-studio")).toBe("video-studio");
    expect(d.open("video-studio")).toBe("video-studio");
    expect(Object.keys(useDesktop.getState().windows)).toEqual(["video-studio"]);
    expect(useDesktop.getState().windows["video-studio"]?.app).toBe("video-studio");
  });

  it("opens library and settings", () => {
    expect(useDesktop.getState().open("library")).toBe("library");
    expect(useDesktop.getState().open("settings")).toBe("settings");
  });

  it("minimises to the next window, focuses back to front, and never grows z", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.minimize("paint");
    expect(useDesktop.getState().focused).toBe("downloader");
    d.focus("paint");
    expect(useDesktop.getState().order).toEqual(["downloader", "paint"]);
    expect(useDesktop.getState().windows.paint?.minimized).toBe(false);
    d.focus("downloader");
    expect(useDesktop.getState().order).toEqual(["paint", "downloader"]);
  });

  it("closes after flushing and remembers the frame", async () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.commitFrame("downloader", { x: 10, y: 20, w: 900, h: 600 });
    expect(await d.close("downloader")).toBe(true);
    const s = useDesktop.getState();
    expect(s.windows.downloader).toBeUndefined();
    expect(s.focused).toBeNull();
    expect(s.lastFrames.downloader).toEqual({ x: 10, y: 20, w: 900, h: 600 });
    d.open("downloader");
    expect(useDesktop.getState().windows.downloader?.frame).toEqual({ x: 10, y: 20, w: 900, h: 600 });
  });

  it("leases full screen and gives it back", () => {
    const d = useDesktop.getState();
    d.open("paint");
    d.toggleMaximize("paint");
    d.setMode("paint", "fullscreen", { leased: true });
    expect(useDesktop.getState().windows.paint?.mode).toBe("fullscreen");
    d.endLease("paint");
    expect(useDesktop.getState().windows.paint?.mode).toBe("maximized");
  });

  it("show desktop minimises everything and brings it back", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.showDesktop();
    expect(Object.values(useDesktop.getState().windows).every((w) => w.minimized)).toBe(true);
    expect(useDesktop.getState().focused).toBeNull();
    useDesktop.getState().showDesktop();
    expect(Object.values(useDesktop.getState().windows).every((w) => !w.minimized)).toBe(true);
    expect(useDesktop.getState().focused).toBe("paint");
  });

  it("sleeps unless held awake, and wakes on focus", async () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.holdAwake("paint", "rec", "Recording");
    expect(await d.sleep("paint")).toBe(false);
    d.holdAwake("paint", "rec", null);
    expect(await d.sleep("paint")).toBe(true);
    expect(useDesktop.getState().windows.paint?.awake).toBe(false);
    useDesktop.getState().focus("paint");
    expect(useDesktop.getState().windows.paint?.awake).toBe(true);
  });

  it("knows which windows can be seen", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    expect(isWindowVisible(useDesktop.getState(), "downloader")).toBe(true);
    d.toggleMaximize("paint");
    expect(isWindowVisible(useDesktop.getState(), "downloader")).toBe(false);
    d.minimize("paint");
    expect(isWindowVisible(useDesktop.getState(), "downloader")).toBe(true);
  });

  it("orders the switcher most recent first", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.open("library");
    d.focus("downloader");
    expect(useDesktop.getState().mru()).toEqual(["downloader", "library", "paint"]);
  });
});

describe("desktop store: window manager actions", () => {
  it("cycles most recent first and wraps both ways", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.open("library");
    // focused: library; mru: library, paint, downloader
    useDesktop.getState().cycle(1);
    expect(useDesktop.getState().focused).toBe("paint");
    // now mru: paint, library, downloader
    useDesktop.getState().cycle(1);
    expect(useDesktop.getState().focused).toBe("library");
    // now mru: library, paint, downloader: backwards wraps to the oldest
    useDesktop.getState().cycle(-1);
    expect(useDesktop.getState().focused).toBe("downloader");
  });

  it("cycle with nothing focused starts at the most recent window", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.focusDesktop();
    useDesktop.getState().cycle(1);
    expect(useDesktop.getState().focused).toBe("paint");
  });

  it("restores the window minimised last", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.open("library");
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    useDesktop.getState().minimize("downloader");
    vi.setSystemTime(2000);
    useDesktop.getState().minimize("paint");
    vi.useRealTimers();
    useDesktop.getState().restoreLastMinimized();
    expect(useDesktop.getState().windows.paint?.minimized).toBe(false);
    expect(useDesktop.getState().windows.downloader?.minimized).toBe(true);
    expect(useDesktop.getState().focused).toBe("paint");
  });

  it("steps through snaps with Mod+Alt+Left/Right and back to normal", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    useDesktop.getState().snapStep("downloader", "left");
    expect(useDesktop.getState().windows.downloader?.snap).toBe("left");
    useDesktop.getState().snapStep("downloader", "left");
    expect(useDesktop.getState().windows.downloader?.snap).toBe("left-two-thirds");
    useDesktop.getState().snapStep("downloader", "right");
    expect(useDesktop.getState().windows.downloader?.snap).toBeNull();
    useDesktop.getState().snapStep("downloader", "right");
    expect(useDesktop.getState().windows.downloader?.snap).toBe("right");
  });

  it("snapping from maximised goes back to a normal window in the zone", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.toggleMaximize("downloader");
    d.snap("downloader", "right");
    expect(useDesktop.getState().windows.downloader).toMatchObject({ mode: "normal", snap: "right" });
  });

  it("full screen remembers where it came from", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.toggleMaximize("downloader");
    useDesktop.getState().toggleFullscreen("downloader");
    expect(useDesktop.getState().windows.downloader?.mode).toBe("fullscreen");
    useDesktop.getState().toggleFullscreen("downloader");
    expect(useDesktop.getState().windows.downloader?.mode).toBe("maximized");
  });

  it("a keep-awake makes closing ask first, naming the reason; closing is still possible after", async () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.holdAwake("downloader", "rec", "Recording a sound");
    useDesktop.getState().requestClose("downloader");
    expect(useDesktop.getState().closeRequest).toBe("downloader");
    expect(useDesktop.getState().windows.downloader).toBeDefined();
    useDesktop.getState().cancelCloseRequest();
    expect(useDesktop.getState().closeRequest).toBeNull();
    expect(useDesktop.getState().windows.downloader).toBeDefined();
    useDesktop.getState().requestClose("downloader");
    await useDesktop.getState().close("downloader");
    expect(useDesktop.getState().windows.downloader).toBeUndefined();
    expect(useDesktop.getState().closeRequest).toBeNull();
  });

  it("closes without asking when nothing holds the window", async () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().requestClose("downloader");
    await vi.waitFor(() => expect(useDesktop.getState().windows.downloader).toBeUndefined());
    expect(useDesktop.getState().closeRequest).toBeNull();
  });

  it("closing the focused window focuses the next one, else the desktop", async () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    await useDesktop.getState().close("paint");
    expect(useDesktop.getState().focused).toBe("downloader");
    await useDesktop.getState().close("downloader");
    expect(useDesktop.getState().focused).toBeNull();
  });

  it("a desktop smaller than an app's minimum maximises its window", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().setArea({ w: 800, h: 500 }, { w: 800, h: 544 });
    const w = useDesktop.getState().windows.downloader!;
    expect(w.mode).toBe("maximized");
    expect(w.frame.w).toBeLessThanOrEqual(800);
  });

  it("re-clamps normal windows when the area shrinks", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.commitFrame("downloader", { x: 1400, y: 700, w: 900, h: 600 });
    useDesktop.getState().setArea({ w: 1300, h: 800 }, { w: 1300, h: 844 });
    const f = useDesktop.getState().windows.downloader!.frame;
    expect(f.x).toBeLessThanOrEqual(1300 - 120);
    expect(f.y).toBeLessThanOrEqual(800 - 36);
  });

  it("commitFrame enforces the app's minimum size", () => {
    useDesktop.getState().open("downloader");
    useDesktop.getState().commitFrame("downloader", { x: 0, y: 0, w: 100, h: 100 });
    expect(useDesktop.getState().windows.downloader?.frame).toMatchObject({ w: 900, h: 576 });
  });

  it("Paint+ and Foundry reopen full screen when they were closed that way; others don't", async () => {
    const list = [mod("paint"), mod("downloader"), mod("foundry")];
    useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
    const ids = ["paint", "downloader", "foundry"];
    for (const id of ids) useDesktop.getState().open(id);
    for (const id of ids) useDesktop.getState().setMode(id, "fullscreen");
    for (const id of ids) await useDesktop.getState().close(id);
    for (const id of ids) useDesktop.getState().open(id);
    expect(useDesktop.getState().windows.paint?.mode).toBe("fullscreen");
    expect(useDesktop.getState().windows.foundry?.mode).toBe("fullscreen");
    expect(useDesktop.getState().windows.downloader?.mode).toBe("normal");
  });

  it("a leased full screen is remembered as the mode it returns to", async () => {
    useDesktop.getState().open("paint");
    useDesktop.getState().setMode("paint", "fullscreen", { leased: true });
    await useDesktop.getState().close("paint");
    useDesktop.getState().open("paint");
    expect(useDesktop.getState().windows.paint?.mode).toBe("normal");
  });

  it("focus is a no-op write when the window is already focused", () => {
    useDesktop.getState().open("downloader");
    const before = useDesktop.getState();
    useDesktop.getState().focus("downloader");
    expect(useDesktop.getState()).toBe(before);
  });

  it("hydrate replaces everything and keeps only the focused window awake", () => {
    useDesktop.getState().open("downloader");
    const frame = { x: 10, y: 10, w: 1000, h: 700 };
    useDesktop.getState().hydrate({
      windows: [
        { id: "paint", app: "paint", frame, mode: "normal", snap: null, minimized: false, awake: false },
        { id: "library", app: "library", frame, mode: "maximized", snap: null, minimized: false, awake: true },
      ],
      focused: "library",
      lastFrames: { paint: frame },
      lastModes: {},
    });
    const s = useDesktop.getState();
    expect(s.order).toEqual(["paint", "library"]);
    expect(s.windows.downloader).toBeUndefined();
    expect(s.windows.paint?.awake).toBe(false);
    expect(s.windows.library?.awake).toBe(true);
    expect(s.focused).toBe("library");
    expect(s.mru()[0]).toBe("library");
    expect(getKeyTarget()).toBe("library");
  });
});
