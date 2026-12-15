import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { useModules } from "@/state/modules";
import type { ModuleView } from "@/state/modules";
import {
  loadSession,
  parseSession,
  PERSIST_DEBOUNCE_MS,
  planRestore,
  restoreSession,
  saveSession,
  SESSION_KEY,
  sessionFromUI,
  snapshotSession,
  startPersistence,
} from "./persist";
import { useDesktop } from "./store";

function mod(id: string, extra: Partial<ModuleView> = {}): ModuleView {
  return { id, name: id, icon: "box", hidden: false, ...extra } as ModuleView;
}

const initial = useDesktop.getState();
const known = (a: string) => ["downloader", "paint", "library", "video-studio", "edit-studio"].includes(a);

beforeEach(() => {
  localStorage.clear();
  useDesktop.setState({ ...initial, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {}, lastModes: {}, closeRequest: null, interacting: null }, true);
  useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
  const list = [mod("downloader"), mod("paint"), mod("video-studio"), mod("edit-studio", { base: "video-studio" } as Partial<ModuleView>)];
  useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
});

describe("parseSession", () => {
  it("round trips the live state", () => {
    const d = useDesktop.getState();
    d.open("downloader");
    d.open("paint");
    d.commitFrame("paint", { x: 100, y: 80, w: 1000, h: 700 });
    d.minimize("paint");
    d.focus("paint");
    const saved = snapshotSession();
    const back = parseSession(JSON.parse(JSON.stringify(saved)), known);
    expect(back).toEqual(saved);
    expect(back?.open.map((w) => w.id)).toEqual(["downloader", "paint"]);
    expect(back?.open[0]).toMatchObject({ snap: null, minimized: true }); // §24: only the app on screen isn't
    expect(back?.focused).toBe("paint");
    expect(back?.frames.paint).toEqual({ x: 100, y: 80, w: 1000, h: 700 });
    expect(back?.area).toEqual({ w: 1600, h: 900 });
  });

  it("saves a leased full screen as the mode it goes back to", () => {
    const d = useDesktop.getState();
    d.open("paint");
    d.toggleMaximize("paint");
    d.setMode("paint", "fullscreen", { leased: true });
    expect(snapshotSession().open[0]?.mode).toBe("maximized");
  });

  it("remembers a full-screen preference per app", async () => {
    const d = useDesktop.getState();
    d.open("paint");
    d.setMode("paint", "fullscreen");
    await d.close("paint");
    expect(snapshotSession().frames.paint?.mode).toBe("fullscreen");
  });

  it("returns null for anything that is not a version 1 object, and never throws", () => {
    for (const bad of [null, undefined, 5, "x", [], { v: 2 }, { open: [] }]) expect(parseSession(bad, known)).toBeNull();
  });

  it("falls back field by field", () => {
    const p = parseSession(
      {
        v: 1,
        open: [
          { id: "x", app: "nope", mode: "normal", snap: null, minimized: false }, // unknown app: dropped
          { id: "downloader", app: "downloader", mode: "weird", snap: "sideways", minimized: "yes" }, // bad fields: defaults
          { id: "downloader", app: "downloader", mode: "maximized", snap: null, minimized: false }, // duplicate: dropped
          "garbage",
          { app: 4 },
          { id: "paint", app: "paint", mode: "maximized", snap: "left", minimized: true }, // snap only belongs to normal windows
        ],
        focused: "nope",
        frames: {
          downloader: { x: 1, y: 2, w: 3, h: 4 },
          paint: { x: "1", y: 2, w: 3, h: 4 },
          nope: { x: 1, y: 2, w: 3, h: 4 },
          library: { x: 1, y: 2, w: 0, h: 4 },
        },
        area: { w: -1, h: "x" },
      },
      known,
    );
    expect(p).toEqual({
      v: 1,
      open: [
        { id: "downloader", app: "downloader", mode: "normal", snap: null, minimized: false },
        { id: "paint", app: "paint", mode: "maximized", snap: null, minimized: true },
      ],
      focused: null,
      frames: { downloader: { x: 1, y: 2, w: 3, h: 4 } },
      area: { w: 0, h: 0 },
    });
  });

  it("maps a family member to the family's window", () => {
    const p = parseSession({ v: 1, open: [{ id: "x", app: "edit-studio", mode: "normal", snap: null, minimized: false }], focused: "video-studio", frames: {}, area: { w: 1, h: 1 } }, known);
    expect(p?.open).toEqual([{ id: "video-studio", app: "edit-studio", mode: "normal", snap: null, minimized: false }]);
    expect(p?.focused).toBe("video-studio");
  });
});

describe("loading", () => {
  it("reads the saved session", () => {
    useDesktop.getState().open("downloader");
    saveSession();
    expect(loadSession(known)?.open.map((w) => w.app)).toEqual(["downloader"]);
  });

  it("is null when storage holds nothing or junk", () => {
    expect(loadSession(known)).toBeNull();
    localStorage.setItem(SESSION_KEY, "{not json");
    expect(loadSession(known)).toBeNull();
  });

  it("migrates the old sidebar's current tool into the first window, once", () => {
    localStorage.setItem("toolbox.ui", JSON.stringify({ view: "paint", pinned: ["paint"], recentTools: ["downloader"] }));
    const s = loadSession(known);
    expect(s?.open).toEqual([{ id: "paint", app: "paint", mode: "normal", snap: null, minimized: false }]);
    expect(s?.focused).toBe("paint");
    // Once a session exists it wins over the old key.
    localStorage.setItem(SESSION_KEY, JSON.stringify({ v: 1, open: [], focused: null, frames: {}, area: { w: 1, h: 1 } }));
    expect(loadSession(known)?.open).toEqual([]);
  });

  it("doesn't migrate a view that isn't an app", () => {
    expect(sessionFromUI({ view: "setup" }, known)).toBeNull();
    expect(sessionFromUI({ view: 4 }, known)).toBeNull();
    expect(sessionFromUI(null, known)).toBeNull();
  });
});

describe("restoring", () => {
  const saved = {
    v: 1 as const,
    open: [
      { id: "downloader", app: "downloader", mode: "normal" as const, snap: null, minimized: false },
      { id: "paint", app: "paint", mode: "maximized" as const, snap: null, minimized: false },
      { id: "library", app: "library", mode: "normal" as const, snap: "left" as const, minimized: true },
    ],
    focused: "paint",
    frames: { downloader: { x: 100, y: 60, w: 1000, h: 700 }, library: { x: 20, y: 20, w: 900, h: 600 } },
    area: { w: 1600, h: 900 },
  };

  it("brings every window back, only the focused one awake", () => {
    expect(restoreSession(saved)).toBe(true);
    const s = useDesktop.getState();
    expect(s.order).toEqual(["downloader", "paint", "library"]);
    expect(s.focused).toBe("paint");
    expect(Object.values(s.windows).map((w) => [w.id, w.awake])).toEqual([
      ["downloader", false],
      ["paint", true],
      ["library", false],
    ]);
    expect(s.windows.downloader?.frame).toEqual({ x: 100, y: 60, w: 1000, h: 700 });
    expect(s.windows.paint?.mode).toBe("maximized");
    expect(s.windows.library).toMatchObject({ snap: null, minimized: true, mode: "maximized" }); // §24: no snaps, one app on screen
    expect(s.windows.downloader?.minimized).toBe(true);
    expect(s.lastFrames.downloader).toEqual({ x: 100, y: 60, w: 1000, h: 700 });
  });

  it("replaces whatever the shell had opened before the session loaded", () => {
    useDesktop.getState().open("video-studio");
    restoreSession(saved);
    expect(Object.keys(useDesktop.getState().windows)).not.toContain("video-studio");
  });

  it("does nothing without a session", () => {
    useDesktop.getState().open("downloader");
    expect(restoreSession(null)).toBe(false);
    expect(useDesktop.getState().order).toEqual(["downloader"]);
  });

  it("rescales frames when the area changed by more than 20 %, clamps them otherwise", () => {
    const small = planRestore(saved, { w: 800, h: 450 });
    expect(small.windows[0]?.frame.w).toBeLessThanOrEqual(800);
    expect(small.lastFrames.downloader?.x).toBeLessThan(100);
    const same = planRestore(saved, { w: 1500, h: 880 });
    expect(same.lastFrames.downloader).toEqual({ x: 100, y: 60, w: 1000, h: 700 });
  });

  it("reopens Paint+ and Foundry full screen when their frame said so", () => {
    const closed = { ...saved, open: [], focused: null, frames: { paint: { x: 0, y: 0, w: 1200, h: 800, mode: "fullscreen" as const }, downloader: { x: 10, y: 10, w: 1000, h: 700, mode: "fullscreen" as const } } };
    restoreSession(closed);
    useDesktop.getState().open("paint");
    useDesktop.getState().open("downloader");
    expect(useDesktop.getState().windows.paint?.mode).toBe("fullscreen");
    // Only Paint+ and Foundry do; any other app opens as a page (§24).
    expect(useDesktop.getState().windows.downloader?.mode).toBe("maximized");
  });
});

describe("saving", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is debounced to 500 ms and never during a drag", () => {
    const stop = startPersistence();
    useDesktop.getState().open("downloader");
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS - 10);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    vi.advanceTimersByTime(20);
    expect(JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}").open).toHaveLength(1);

    localStorage.removeItem(SESSION_KEY);
    useDesktop.getState().setInteracting("downloader");
    useDesktop.getState().open("paint");
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS * 3);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    useDesktop.getState().setInteracting(null);
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS + 10);
    expect(JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}").open).toHaveLength(2);
    stop();
  });

  it("writes the last state when it stops", () => {
    const stop = startPersistence();
    useDesktop.getState().open("downloader");
    stop();
    expect(JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}").open).toHaveLength(1);
  });
});
