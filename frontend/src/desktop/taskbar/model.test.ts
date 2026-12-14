import { describe, expect, it } from "vitest";
import {
  buttonState,
  clickAction,
  digitItem,
  fitButtons,
  jobWindowId,
  needsTodayFlyout,
  reorderPins,
  shouldAutoHide,
  taskbarItems,
  windowJobs,
  type TaskbarItem,
} from "./model";

const win = (id: string, openedAt: number, app = id) => ({ id, app, openedAt });
const known = () => true;

describe("taskbarItems", () => {
  it("lists pinned apps first in pin order, then running apps in open order", () => {
    const windows = { b: win("b", 30), a: win("a", 10), c: win("c", 20), p: win("p", 5) };
    const items = taskbarItems(["p", "x"], windows, [], known);
    expect(items.map((i) => [i.id, i.pinned, i.running])).toEqual([
      ["p", true, true],
      ["x", true, false],
      ["a", false, true],
      ["c", false, true],
      ["b", false, true],
    ]);
  });

  it("maps a pinned family member to its window and shows the member in use", () => {
    // edit-studio shares video-studio's window
    const items = taskbarItems(["edit-studio"], { "video-studio": win("video-studio", 1, "video-studio") }, [], (a) => a !== "gone");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "video-studio", app: "video-studio", pinned: true, running: true });
  });

  it("drops pins of unknown apps and duplicate pins of one window", () => {
    const items = taskbarItems(["gone", "edit-studio", "video-studio"], {}, [], (a) => a !== "gone");
    expect(items.map((i) => i.id)).toEqual(["video-studio"]);
  });

  it("shows apps that live only in an OS window, after the rest", () => {
    const items = taskbarItems(["library"], { paint: win("paint", 1) }, ["tool:downloader", "tool:paint"], known);
    expect(items.map((i) => [i.id, i.running, i.popped])).toEqual([
      ["library", false, null],
      ["paint", true, "tool:paint"],
      ["downloader", false, "tool:downloader"],
    ]);
  });
});

describe("buttonState and clickAction", () => {
  const w = (minimized: boolean, awake: boolean) => ({ minimized, awake });
  const cases: [string, ReturnType<typeof w> | undefined, boolean, boolean, string][] = [
    ["not running", undefined, false, false, "idle"],
    ["running", w(false, true), false, false, "running"],
    ["focused", w(false, true), true, false, "focused"],
    ["minimised", w(true, true), false, false, "minimized"],
    ["asleep wins over minimised", w(true, false), false, false, "asleep"],
    ["popped out wins", w(false, true), true, true, "popped"],
  ];
  it.each(cases)("%s", (_n, win_, focused, popped, want) => {
    expect(buttonState(win_, focused, popped)).toBe(want);
  });

  it("follows Windows' taskbar semantics", () => {
    const item = (running: boolean, popped: string | null) => ({ running, popped });
    expect(clickAction(item(false, null), "idle")).toBe("open");
    expect(clickAction(item(true, null), "running")).toBe("focus");
    expect(clickAction(item(true, null), "minimized")).toBe("focus");
    expect(clickAction(item(true, null), "asleep")).toBe("focus");
    expect(clickAction(item(true, null), "focused")).toBe("minimize");
    expect(clickAction(item(false, "tool:x"), "popped")).toBe("focus-os");
  });
});

describe("windowJobs", () => {
  const A = ["queued", "running"];
  const job = (moduleId: string, status: string, progress: number, quiet = false) => ({ moduleId, status, progress, quiet });
  it("is empty without active jobs of the app", () => {
    expect(windowJobs([job("a", "done", 1), job("b", "running", 0.5)], "a", A)).toEqual({ active: 0, fill: 0 });
  });
  it("averages determinate jobs, queued ones counting as zero", () => {
    expect(windowJobs([job("a", "running", 0.5), job("a", "queued", 0), job("a", "running", 1)], "a", A)).toEqual({ active: 3, fill: 0.5 });
  });
  it("is indeterminate (-1) when every active job is", () => {
    expect(windowJobs([job("a", "running", -1), job("a", "running", -1)], "a", A)).toEqual({ active: 2, fill: -1 });
    expect(windowJobs([job("a", "running", -1), job("a", "running", 0.4)], "a", A)).toEqual({ active: 2, fill: 0.4 });
  });
  it("ignores quiet jobs and counts a variant and a hidden helper under their window", () => {
    expect(windowJobs([job("a", "running", 0.5, true)], "a", A).active).toBe(0);
    expect(jobWindowId("edit-studio")).toBe("video-studio");
    expect(jobWindowId("lan-receive")).toBe("lan-share");
    expect(windowJobs([job("lan-receive", "running", 0.2)], "lan-share", A).active).toBe(1);
  });
});

describe("fitButtons", () => {
  const item = (id: string, running: boolean): TaskbarItem => ({ id, app: id, pinned: false, running, popped: null });
  const items = ["a", "b", "c", "d", "e", "f"].map((id, i) => item(id, i < 3));

  it("shows everything with labels when it fits, or when the width isn't known", () => {
    expect(fitButtons(items, 0, null)).toMatchObject({ labels: true, overflow: [] });
    const wide = fitButtons(items, 3 * 140 + 3 * 44 + 5 * 2, null);
    expect(wide.labels).toBe(true);
    expect(wide.overflow).toEqual([]);
  });

  it("drops the labels first", () => {
    const f = fitButtons(items, 6 * 44 + 5 * 2, null);
    expect(f.labels).toBe(false);
    expect(f.visible).toHaveLength(6);
    expect(f.overflow).toEqual([]);
  });

  it("then moves the extra buttons into the overflow, keeping the focused one visible", () => {
    const f = fitButtons(items, 4 * 46 + 44, "f");
    expect(f.labels).toBe(false);
    expect(f.visible.map((i) => i.id)).toEqual(["a", "b", "c", "f"]);
    expect(f.overflow.map((i) => i.id)).toEqual(["d", "e"]);
  });
});

describe("pins and digits", () => {
  it("reorders and pins before another", () => {
    expect(reorderPins(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorderPins(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
    expect(reorderPins(["a", "b"], "z", "b")).toEqual(["a", "z", "b"]);
    expect(reorderPins(["a", "b"], "z", "missing")).toEqual(["a", "b", "z"]);
  });
  it("Mod+n is the n-th button", () => {
    const items = ["a", "b"].map((id) => ({ id, app: id, pinned: true, running: false, popped: null }));
    expect(digitItem(items, 2)?.id).toBe("b");
    expect(digitItem(items, 3)).toBeNull();
  });
});

describe("auto-hide and the Today flyout", () => {
  it("follows the setting, and always hides under full screen", () => {
    expect(shouldAutoHide("never", "maximized", 600)).toBe(false);
    expect(shouldAutoHide("never", "fullscreen", 900)).toBe(true);
    expect(shouldAutoHide("always", null, 1080)).toBe(true);
    expect(shouldAutoHide("short", "maximized", 700)).toBe(true);
    expect(shouldAutoHide("short", "maximized", 760)).toBe(false);
    expect(shouldAutoHide("short", "normal", 700)).toBe(false);
    expect(shouldAutoHide("short", null, 700)).toBe(false);
  });
  it("shows Today when the widget column is hidden or covered", () => {
    expect(needsTodayFlyout(1279, "normal")).toBe(true);
    expect(needsTodayFlyout(1280, "normal")).toBe(false);
    expect(needsTodayFlyout(1920, "maximized")).toBe(true);
    expect(needsTodayFlyout(1920, null)).toBe(false);
  });
});
