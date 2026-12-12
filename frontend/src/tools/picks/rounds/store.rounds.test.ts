import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  Save: vi.fn(),
  Load: vi.fn(),
  Create: vi.fn(),
  FillSizes: vi.fn(),
  FinishRounds: vi.fn(),
  WarmThumbs: vi.fn(),
}));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, PicksService: { ...api, Sessions: vi.fn(), DefaultExport: vi.fn() } };
});
vi.mock("@/components/toast", () => toasts);

import { createSession } from "../actions";
import { flatDoc, makeDoc } from "../fixtures";
import { normalizeDoc } from "../logic";
import { replayRounds } from "../rounds";
import { BRIDGED_ACTIONS, usePicks } from "../store";

const st = () => usePicks.getState();

function open(doc = flatDoc(10)) {
  st().openDoc("p1", doc);
}

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset());
  api.Save.mockResolvedValue({});
  toasts.toast.mockReset();
  localStorage.clear();
  st().closeSession();
});

describe("Rounds in the store", () => {
  it("starts Rounds on W and shows round 1", () => {
    open();
    expect(st().handleKey("w")).toBe(true);
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel).toMatchObject({ round: 1, reached: 1, cap1: 400, cap3: 20 });
  });

  it("asks for picture sizes only when some are unknown", async () => {
    open();
    st().startRounds();
    expect(api.FillSizes).not.toHaveBeenCalled();
    const d = flatDoc(3);
    d.items[1] = { ...d.items[1]!, w: 0, h: 0 };
    api.FillSizes.mockResolvedValue({ ...d, items: d.items.map((it) => ({ ...it, w: 800, h: 1200 })) });
    st().openDoc("p1", d);
    st().startRounds();
    await vi.waitFor(() => expect(api.FillSizes).toHaveBeenCalledWith("p1"));
    await vi.waitFor(() => expect(st().doc?.items[1]?.w).toBe(800));
  });

  it("votes, undoes and redoes", () => {
    open();
    st().startRounds();
    expect(st().roundsVote(1, 2, 1)).toBe(true);
    expect(st().roundsVote(1, 3, -1)).toBe(true);
    let r = replayRounds(st().doc!);
    expect(r.count1).toBe(1);
    expect(st().roundsUndo()).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(1);
    expect(st().roundsRedoVote()).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(2);
    // a new vote clears redo
    st().roundsUndo();
    st().roundsVote(1, 4, 1);
    expect(st().roundsRedoVote()).toBe(false);
    r = replayRounds(st().doc!);
    expect(r.count1).toBe(2);
  });

  it("Ctrl+Z undoes the funnel's vote, not a pick", () => {
    open();
    st().startRounds();
    st().roundsVote(1, 0, 1);
    expect(st().handleKey("z", { ctrl: true })).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(0);
    expect(st().handleKey("z", { ctrl: true, shift: true })).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(1);
  });

  it("A, D and S act on the hovered photo, else the focused one", () => {
    open();
    st().startRounds();
    st().setRoundsFocus(4);
    st().handleKey("a");
    expect(replayRounds(st().doc!).v1[4]).toBe(1);
    st().setHover(5);
    st().handleKey("d");
    expect(replayRounds(st().doc!).v1[5]).toBe(-1);
    st().handleKey("s");
    expect(replayRounds(st().doc!).v1[5]).toBe(0);
    expect(replayRounds(st().doc!).v1[4]).toBe(1);
  });

  it("refuses a like over the cap with the toast and a flag", () => {
    open();
    st().startRounds();
    st().roundsVote(1, 0, 1);
    st().roundsVote(1, 1, 1);
    st().setRoundsCap1(2);
    expect(st().roundsVote(1, 2, 1)).toBe(false);
    expect(st().roundsRefused?.item).toBe(2);
    expect(toasts.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "2 liked: that's the cap. Unlike one to like this." }));
    expect(replayRounds(st().doc!).count1).toBe(2);
  });

  it("keeps Cap1 at or above the current likes", () => {
    open();
    st().startRounds();
    for (const i of [0, 1, 2]) st().roundsVote(1, i, 1);
    st().setRoundsCap1(1);
    expect(st().doc!.funnel!.cap1).toBe(3);
    st().setRoundsCap1(5000);
    expect(st().doc!.funnel!.cap1).toBe(10);
  });

  it("moves between rounds and remembers the furthest", () => {
    open();
    st().startRounds();
    st().setRound(3);
    st().setRound(1);
    expect(st().doc!.funnel).toMatchObject({ round: 1, reached: 3 });
  });

  it("Cap3 follows the target", () => {
    open();
    st().startRounds();
    st().setTarget(12);
    expect(st().doc!.funnel!.cap3).toBe(12);
  });

  it("raises seen and records visited sets once", () => {
    open();
    st().startRounds();
    st().roundsSeen(5);
    st().roundsSeen(3);
    st().roundsVisit(0);
    st().roundsVisit(0);
    expect(st().doc!.funnel).toMatchObject({ seen1: 5, visited2: [0] });
  });

  it("remembers rows and Fit per session and round", () => {
    open();
    st().startRounds();
    st().setRoundsRows(1, 5);
    st().setRoundsFit(2, false);
    st().openDoc("p1", st().doc!);
    st().startRounds();
    expect(st().roundsRows[1]).toBe(5);
    expect(st().roundsFit[2]).toBe(false);
  });

  it("Escape leaves Rounds for the loupe; keys step aside while a dialog is open", () => {
    open();
    st().startRounds();
    st().setRoundsDialog(true);
    expect(st().handleKey("Escape")).toBe(false);
    st().setRoundsDialog(false);
    expect(st().handleKey("Escape")).toBe(true);
    expect(st().mode).toBe("loupe");
  });

  it("finishing adopts the server's document and shows the report", async () => {
    open();
    st().startRounds();
    st().roundsVote(1, 0, 1);
    const d = st().doc!;
    api.FinishRounds.mockResolvedValue({ ...d, funnel: { ...d.funnel!, finished: 5, round: 4, reached: 4 } });
    expect(await st().finishRounds()).toBe(true);
    expect(st().doc!.funnel).toMatchObject({ finished: 5, round: 4 });
  });

  it("forwards its actions from a part window", () => {
    for (const a of ["roundsVote", "roundsUndo", "setRound", "startRounds"]) expect(BRIDGED_ACTIONS).toContain(a);
  });

  it("a new session opens in Rounds", async () => {
    const doc = makeDoc();
    api.Create.mockResolvedValue({ id: "p9" });
    api.Load.mockResolvedValue({ ...doc, items: doc.items });
    expect(await createSession("Shoot", ["a.jpg"], 20)).toBe(true);
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel?.round).toBe(1);
  });

  it("opens a finished funnel in the loupe and an unfinished one in Rounds", async () => {
    const base = normalizeDoc({ ...flatDoc(4) });
    api.Load.mockResolvedValue({ ...base, funnel: { version: 1, started: 1, cap1: 400, cap3: 20, round: 2, reached: 2, seen1: 0, visited2: [], events: [], finished: 0 } });
    const { openSession } = await import("../actions");
    await openSession("p2");
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel?.round).toBe(2);
    api.Load.mockResolvedValue({ ...base, funnel: { version: 1, started: 1, cap1: 400, cap3: 20, round: 4, reached: 4, seen1: 0, visited2: [], events: [], finished: 9 } });
    await openSession("p3");
    expect(st().mode).toBe("loupe");
  });
});
