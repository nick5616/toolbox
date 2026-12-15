import { beforeEach, describe, expect, it, vi } from "vitest";

const flush = vi.hoisted(() => vi.fn(async (_app: string) => undefined));
vi.mock("@/lib/popout", () => ({
  runBeforeLeave: flush,
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { useModules } from "@/state/modules";
import type { ModuleView } from "@/state/modules";
import { AWAKE_CAP, evaluateSleep, pickSleepers, weightOf } from "./sleep";
import { useDesktop } from "./store";
import type { DesktopState, WindowState } from "./types";

const MIN = 60_000;

function win(id: string, p: Partial<WindowState> = {}): WindowState {
  return {
    id,
    app: id,
    frame: { x: 0, y: 0, w: 900, h: 600 },
    mode: "normal",
    snap: null,
    minimized: false,
    awake: true,
    leased: false,
    leaseReturn: "normal",
    focusSeq: 1,
    doc: null,
    openedAt: 0,
    minimizedAt: 0,
    asleepAt: 0,
    keepAwake: {},
    ...p,
  };
}

function state(list: WindowState[], focused: string | null): Pick<DesktopState, "windows" | "order" | "focused"> {
  return { windows: Object.fromEntries(list.map((w) => [w.id, w])), order: list.map((w) => w.id), focused };
}

const opts = { now: 1_000_000_000, minimizedMs: 20 * MIN };

describe("pickSleepers", () => {
  it("sleeps a window minimised for the whole time, not before", () => {
    const s = state([win("a", { minimized: true, minimizedAt: opts.now - 21 * MIN }), win("b", { minimized: true, minimizedAt: opts.now - 19 * MIN }), win("c")], "c");
    expect(pickSleepers(s, opts)).toEqual(["a"]);
  });

  it("never sleeps the focused window, even minimised for hours", () => {
    const s = state([win("a", { minimized: true, minimizedAt: 1 })], "a");
    expect(pickSleepers(s, opts)).toEqual([]);
  });

  it("never sleeps a window holding a keep-awake", () => {
    const s = state([win("a", { minimized: true, minimizedAt: 1, keepAwake: { x: "Recording" } }), win("b")], "b");
    expect(pickSleepers(s, opts)).toEqual([]);
  });

  it("leaves already sleeping windows alone", () => {
    const s = state([win("a", { awake: false, minimized: true, minimizedAt: 1 }), win("b")], "b");
    expect(pickSleepers(s, opts)).toEqual([]);
  });

  it("keeps up to the cap awake", () => {
    const list = Array.from({ length: AWAKE_CAP }, (_, i) => win(`w${i}`, { focusSeq: i + 1 }));
    expect(pickSleepers(state(list, "w5"), opts)).toEqual([]);
  });

  it("over the cap, the least recently focused minimised window sleeps first", () => {
    const list = [
      win("a", { focusSeq: 1 }),
      win("b", { focusSeq: 2, minimized: true, minimizedAt: opts.now - MIN }),
      win("c", { focusSeq: 3, minimized: true, minimizedAt: opts.now - MIN }),
      win("d", { focusSeq: 4 }),
      win("e", { focusSeq: 5 }),
      win("f", { focusSeq: 6 }),
      win("g", { focusSeq: 7 }),
    ];
    expect(pickSleepers(state(list, "g"), opts)).toEqual(["b"]);
  });

  it("a window fully covered by a maximised one counts as out of the way", () => {
    const list = [
      win("a", { focusSeq: 1 }),
      win("b", { focusSeq: 2 }),
      win("c", { focusSeq: 3 }),
      win("d", { focusSeq: 4 }),
      win("e", { focusSeq: 5 }),
      win("f", { focusSeq: 6 }),
      win("top", { focusSeq: 7, mode: "maximized" }),
    ];
    // Everything under `top` is covered; the least recently focused goes.
    expect(pickSleepers(state(list, "top"), opts)).toEqual(["a"]);
  });

  it("with none out of the way, the least recently focused non-focused window sleeps", () => {
    const list = [win("a", { focusSeq: 5 }), win("b", { focusSeq: 2 }), win("c", { focusSeq: 3 }), win("d", { focusSeq: 4 }), win("e", { focusSeq: 6 }), win("f", { focusSeq: 7 }), win("g", { focusSeq: 8 })];
    expect(pickSleepers(state(list, "g"), opts)).toEqual(["b"]);
  });

  it("heavy apps count 2", () => {
    expect(weightOf(win("paint"))).toBe(2);
    expect(weightOf(win("downloader"))).toBe(1);
    // 3 heavy (6) + 1 light = 7 > 6: one sleeps; 3 heavy alone = 6: none.
    const heavy = [win("paint", { focusSeq: 1 }), win("glam", { focusSeq: 2 }), win("flipbook", { focusSeq: 3 })];
    expect(pickSleepers(state(heavy, "flipbook"), opts)).toEqual([]);
    expect(pickSleepers(state([...heavy, win("downloader", { focusSeq: 4 })], "downloader"), opts)).toEqual(["paint"]);
  });

  it("sleeps as many as it takes to get under the cap, never the focused or held ones", () => {
    const list = [
      win("paint", { focusSeq: 1, keepAwake: { r: "Recording" } }),
      win("glam", { focusSeq: 2 }),
      win("flipbook", { focusSeq: 3 }),
      win("grade", { focusSeq: 4 }),
      win("downloader", { focusSeq: 5 }),
    ];
    // Weights 2+2+2+2+1 = 9 > 6: glam (least recently focused) goes, then flipbook (7 > 6), then it stops.
    const out = pickSleepers(state(list, "downloader"), opts);
    expect(out).toEqual(["glam", "flipbook"]);
    expect(out).not.toContain("paint");
    expect(out).not.toContain("downloader");
  });

  it("the timer and the cap don't double count a window", () => {
    const list = [win("a", { minimized: true, minimizedAt: 1 }), ...Array.from({ length: 6 }, (_, i) => win(`w${i}`, { focusSeq: i + 2 }))];
    expect(pickSleepers(state(list, "w5"), opts)).toEqual(["a"]);
  });
});

describe("evaluateSleep", () => {
  function mod(id: string): ModuleView {
    return { id, name: id, icon: "box", hidden: false } as ModuleView;
  }
  const initial = useDesktop.getState();

  beforeEach(() => {
    flush.mockClear();
    useDesktop.setState({ ...initial, windows: {}, order: [], focused: null, seq: 0, showingDesktop: null, lastFrames: {}, lastModes: {}, closeRequest: null }, true);
    useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
    const list = ["a", "b", "c"].map(mod);
    useModules.setState({ list, byId: Object.fromEntries(list.map((m) => [m.id, m])) });
  });

  it("flushes the tool before it unmounts, then marks the window asleep", async () => {
    const d = useDesktop.getState();
    d.open("a");
    d.open("b");
    d.minimize("a");
    const t = useDesktop.getState().windows.a!.minimizedAt;
    const slept = await evaluateSleep(t + 21 * MIN);
    expect(slept).toEqual(["a"]);
    expect(flush).toHaveBeenCalledWith("a");
    expect(useDesktop.getState().windows.a?.awake).toBe(false);
    expect(useDesktop.getState().windows.b?.awake).toBe(true);
  });

  it("a window the user wakes again by focusing it is awake and no longer eligible", async () => {
    const d = useDesktop.getState();
    d.open("a");
    d.open("b");
    d.minimize("a");
    await evaluateSleep(useDesktop.getState().windows.a!.minimizedAt + 21 * MIN);
    useDesktop.getState().focus("a");
    expect(useDesktop.getState().windows.a?.awake).toBe(true);
    // §24: focusing a hides b, so b is the one that can sleep now; a, on screen, can't.
    expect(await evaluateSleep(Date.now() + 100 * MIN)).toEqual(["b"]);
  });
});
