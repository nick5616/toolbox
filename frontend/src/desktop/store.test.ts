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
