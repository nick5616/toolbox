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
    expect(st().doc?.funnel).toMatchObject({ round: 1, reached: 1, cap1: 7, cap4: 20 });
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

  it("Q super likes the hovered photo (never toggles); R and Shift+R turn it", () => {
    open();
    st().startRounds();
    st().setHover(3);
    expect(st().handleKey("q")).toBe(true);
    let s = replayRounds(st().doc!);
    expect([s.v1[3], s.stars[0][3]]).toEqual([1, true]);
    st().handleKey("q");
    expect(replayRounds(st().doc!).stars[0][3]).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(1);
    st().handleKey("z", { ctrl: true });
    s = replayRounds(st().doc!);
    expect([s.v1[3], s.stars[0][3]]).toEqual([0, false]);
    st().handleKey("r");
    expect(st().doc!.items[3]?.rot).toBe(90);
    st().handleKey("r", { shift: true });
    st().handleKey("r", { shift: true });
    expect(st().doc!.items[3]?.rot).toBe(270);
    expect(st().dirty).toBe(true);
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

  it("Cap4 follows the target", () => {
    open();
    st().startRounds();
    st().setTarget(12);
    expect(st().doc!.funnel!.cap4).toBe(12);
    expect("cap3" in st().doc!.funnel!).toBe(false);
  });

  it("raises seen and records visited sets once", () => {
    open();
    st().startRounds();
    st().roundsSeen(5);
    st().roundsSeen(3);
    st().setRound(2);
    st().roundsVisit(0);
    st().roundsVisit(0);
    st().roundsVisit(1, 3);
    st().setRound(3);
    st().roundsVisit(4);
    expect(st().doc!.funnel).toMatchObject({ seen1: 5, visited2: [0], visited3: [1, 4] });
    // Not a set round: nothing to record.
    st().setRound(1);
    st().roundsVisit(9);
    expect(st().doc!.funnel).toMatchObject({ visited2: [0], visited3: [1, 4] });
  });

  it("saves the set on screen per round in funnel.set2 / set3", () => {
    open(makeDoc({ setups: 3, bursts: 2, per: 2 }));
    st().startRounds();
    st().setRound(2);
    st().setRoundsSet(2);
    expect(st().doc!.funnel).toMatchObject({ set2: 2 });
    expect(st().doc!.funnel!.set3 ?? null).toBeNull();
    st().setRound(3);
    st().setRoundsSet(1);
    expect(st().doc!.funnel).toMatchObject({ set2: 2, set3: 1 });
    st().setRoundsSet(null);
    expect(st().doc!.funnel!.set3).toBeUndefined();
    expect(st().doc!.funnel!.set2).toBe(2);
    // Plain chunks forget both (the keys mean something else).
    st().setRoundsSet(0, 3);
    st().setRoundsChunks(true);
    expect(st().doc!.funnel!.set2).toBeUndefined();
    expect(st().doc!.funnel!.set3).toBeUndefined();
  });

  it("Screen 5 is the report: the tabs reach 1..5", () => {
    open();
    st().startRounds();
    st().setRound(5);
    expect(st().doc!.funnel).toMatchObject({ round: 5, reached: 5 });
    st().setRound(6 as never);
    expect(st().doc!.funnel!.round).toBe(5);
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
    api.FinishRounds.mockResolvedValue({ ...d, funnel: { ...d.funnel!, finished: 5, round: 5, reached: 5 } });
    expect(await st().finishRounds()).toBe(true);
    expect(st().doc!.funnel).toMatchObject({ finished: 5, round: 5 });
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

  it("opens on the wall: at its round, a finished funnel on the Report, a fresh session in Round 1", async () => {
    const base = normalizeDoc({ ...flatDoc(4) });
    api.Load.mockResolvedValue({ ...base, funnel: { version: 3, started: 1, cap1: 400, cap4: 20, round: 2, reached: 2, seen1: 0, visited2: [], visited3: [], events: [], finished: 0 } });
    const { openSession } = await import("../actions");
    await openSession("p2");
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel?.round).toBe(2);
    api.Load.mockResolvedValue({ ...base, funnel: { version: 3, started: 1, cap1: 400, cap4: 20, round: 1, reached: 4, seen1: 0, visited2: [], visited3: [], events: [], finished: 9 } });
    await openSession("p3");
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel?.round).toBe(5);
    api.Load.mockResolvedValue({ ...base });
    await openSession("p4");
    expect(st().mode).toBe("rounds");
    expect(st().doc?.funnel).toMatchObject({ round: 1 });
  });

  it("opens in the mode the session was last left in", async () => {
    const base = normalizeDoc({ ...flatDoc(4) });
    api.Load.mockResolvedValue({ ...base });
    const { openSession } = await import("../actions");
    await openSession("p5");
    expect(st().mode).toBe("rounds");
    st().stopRounds(); // leaves for the loupe
    st().closeSession();
    await openSession("p5");
    expect(st().mode).toBe("loupe");
    expect(st().doc?.funnel).toBeFalsy();
    st().setMode("grid");
    st().closeSession();
    await openSession("p5");
    expect(st().mode).toBe("grid");
    st().startRounds();
    st().closeSession();
    await openSession("p5");
    expect(st().mode).toBe("rounds");
    // another session is unaffected
    api.Load.mockResolvedValue({ ...base });
    await openSession("p6");
    expect(st().mode).toBe("rounds");
  });

  it("keeps the rows prefs when the mode is remembered", () => {
    open();
    st().startRounds();
    st().setRoundsRows(1, 11);
    st().stopRounds();
    const prefs = JSON.parse(localStorage.getItem("picks.rounds.p1") ?? "{}") as { rows?: Record<string, number>; mode?: string };
    expect(prefs.rows?.["1"]).toBe(11);
    expect(prefs.mode).toBe("loupe");
    st().startRounds();
    st().setRoundsRows(1, 40);
    expect(st().roundsRows[1]).toBe(12);
  });
});

describe("mass operations in the store", () => {
  const items = (...n: number[]) => n;

  it("roundsVoteMany is one batch, one undo step and one redo", () => {
    open(flatDoc(10));
    st().startRounds();
    st().roundsVote(1, 9, 1);
    expect(st().roundsVoteMany(1, items(0, 1, 2), 1)).toBe(3);
    const ev = st().doc!.funnel!.events;
    expect(ev).toHaveLength(4);
    expect(new Set(ev.slice(1).map((e) => e.b)).size).toBe(1);
    expect(ev[1]!.b).toBeGreaterThan(0);
    expect(st().roundsUndo()).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(1);
    expect(replayRounds(st().doc!).count1).toBe(1);
    expect(st().roundsRedoVote()).toBe(true);
    expect(replayRounds(st().doc!).count1).toBe(4);
    // a new batch gets a new number
    st().roundsVoteMany(1, items(3, 4), 1);
    const b = st().doc!.funnel!.events.map((e) => e.b ?? 0);
    expect(b[b.length - 1]).toBeGreaterThan(b[1]!);
  });

  it("a mass vote clears redo and remembers the anchor", () => {
    open(flatDoc(10));
    st().startRounds();
    st().roundsVote(1, 0, 1);
    st().roundsUndo();
    expect(st().roundsRedo).toHaveLength(1);
    st().roundsVoteMany(1, items(1, 2, 3), 1);
    expect(st().roundsRedo).toHaveLength(0);
    expect(st().roundsAnchor[1]).toBe(3);
    st().roundsVoteMany(1, items(5, 6), 1, 5);
    expect(st().roundsAnchor[1]).toBe(5);
    st().roundsVote(1, 8, 1);
    expect(st().roundsAnchor[1]).toBe(8);
  });

  it("at the cap likes what fits and shows one toast with the counts", () => {
    open(flatDoc(10));
    st().startRounds();
    st().setRoundsCap1(4);
    st().roundsVoteMany(1, items(0, 1), 1);
    toasts.toast.mockClear();
    expect(st().roundsVoteMany(1, items(2, 3, 4, 5, 6), 1)).toBe(2);
    expect(replayRounds(st().doc!).count1).toBe(4);
    expect(toasts.toast).toHaveBeenCalledTimes(1);
    expect(toasts.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Liked 2; 3 more would pass 4" }));
    // all refused: the plain cap message
    expect(st().roundsVoteMany(1, items(7, 8), 1)).toBe(0);
    expect(toasts.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "4 liked: that's the cap. Unlike one to like this." }));
    expect(st().roundsRefused?.item).toBe(7);
  });

  it("Shift+A, D and S act on everything on screen, each one undo step", () => {
    open(flatDoc(10));
    st().startRounds();
    st().setRoundsVisible([2, 3, 4, 5]);
    expect(st().handleKey("A", { shift: true })).toBe(true);
    expect(replayRounds(st().doc!).liked1.filter(Boolean)).toHaveLength(4);
    st().handleKey("D", { shift: true });
    expect(replayRounds(st().doc!).v1.filter((v) => v === -1)).toHaveLength(4);
    st().handleKey("S", { shift: true });
    expect(replayRounds(st().doc!).v1.every((v) => v === 0)).toBe(true);
    st().roundsUndo();
    expect(replayRounds(st().doc!).v1.filter((v) => v === -1)).toHaveLength(4);
    // plain A still acts on one photo
    st().setHover(7);
    st().handleKey("a");
    expect(replayRounds(st().doc!).v1[7]).toBe(1);
  });

  it("Round 2: Shift+A marks the whole set good enough, Shift+D not, Shift+S clears: one undo step each", () => {
    open(flatDoc(8));
    st().startRounds();
    st().roundsVoteMany(1, items(0, 1, 2, 3), 1);
    st().setRound(2);
    st().setRoundsVisible([0, 1, 2, 3]);
    expect(replayRounds(st().doc!).count2).toBe(0); // unmarked doesn't go on
    const before = st().doc!.funnel!.events.length;
    st().handleKey("A", { shift: true });
    expect(replayRounds(st().doc!).count2).toBe(4);
    expect(st().doc!.funnel!.events).toHaveLength(before + 4);
    expect(st().roundsUndo()).toBe(true); // the whole batch
    expect(st().doc!.funnel!.events).toHaveLength(before);
    st().roundsRedoVote();
    st().handleKey("D", { shift: true });
    expect(replayRounds(st().doc!).count2).toBe(0);
    expect(replayRounds(st().doc!).v2).toEqual([-1, -1, -1, -1, 0, 0, 0, 0]);
    st().handleKey("S", { shift: true });
    expect(replayRounds(st().doc!).v2.every((v) => v === 0)).toBe(true);
    // nothing to do: no events added
    const n = st().doc!.funnel!.events.length;
    st().handleKey("S", { shift: true });
    expect(st().doc!.funnel!.events).toHaveLength(n);
  });

  it("Round 3: Shift+D cuts the whole set of good-enough photos, Shift+A keeps, as one undo step", () => {
    open(flatDoc(8));
    st().startRounds();
    st().roundsVoteMany(1, items(0, 1, 2, 3), 1);
    st().setRound(2);
    st().roundsVoteMany(2, items(0, 1, 2), 1);
    st().setRound(3);
    st().setRoundsVisible([0, 1, 2]);
    const before = st().doc!.funnel!.events.length;
    st().handleKey("D", { shift: true });
    expect(replayRounds(st().doc!).count3).toBe(0);
    expect(st().doc!.funnel!.events).toHaveLength(before + 3);
    expect(st().roundsUndo()).toBe(true);
    expect(st().doc!.funnel!.events).toHaveLength(before);
    expect(replayRounds(st().doc!).count3).toBe(3);
    st().roundsRedoVote();
    st().handleKey("A", { shift: true });
    expect(replayRounds(st().doc!).count3).toBe(3);
    // Item 3 was liked but never marked good enough: Round 3 never takes it.
    expect(st().roundsVoteMany(3, items(3), -1)).toBe(0);
    // A, D and S on one photo follow the round's rules.
    st().setRoundsFocus(1);
    st().handleKey("d");
    expect(replayRounds(st().doc!).v3[1]).toBe(-1);
    st().handleKey("s");
    expect(replayRounds(st().doc!).v3[1]).toBe(0);
  });

  it("Round 4 refuses likes over the cap and names Cap4 in the toast", () => {
    open(flatDoc(8, 2));
    st().startRounds();
    st().roundsVoteMany(1, items(0, 1, 2, 3), 1);
    st().setRound(2);
    st().roundsVoteMany(2, items(0, 1, 2, 3), 1);
    st().setRound(4);
    expect(st().roundsVoteMany(4, items(0, 1, 2), 1)).toBe(2);
    expect(replayRounds(st().doc!).count4).toBe(2);
    expect(toasts.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Liked 2; 1 more would pass 2" }));
    expect(st().roundsVote(4, 3, 1)).toBe(false);
    expect(st().roundsRefused?.item).toBe(3);
  });

  it("the part window can forward the mass actions", () => {
    for (const a of ["roundsVoteMany", "roundsActVisible", "roundsRotate"]) expect(BRIDGED_ACTIONS).toContain(a);
  });
});
