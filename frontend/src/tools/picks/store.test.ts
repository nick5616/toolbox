import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  Save: vi.fn(),
  Load: vi.fn(),
  Suggest: vi.fn(),
  Export: vi.fn(),
  ListText: vi.fn(),
  Create: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, PicksService: { ...api, Sessions: vi.fn(), DefaultExport: vi.fn() } };
});

import { PickState } from "@/lib/api";
import { SAVE_DEBOUNCE_MS, flushSave, reloadAnalysis, startAutosave, suggest } from "./actions";
import { flatDoc, makeDoc } from "./fixtures";
import { NONE, NOT_THIS, PICKED, REJECTED, SUGGESTED, pickedCount } from "./logic";
import { BRIDGED_ACTIONS, usePicks } from "./store";

const st = () => usePicks.getState();

function open(doc = makeDoc()) {
  usePicks.setState({ id: "p1", dirty: false });
  st().openDoc("p1", doc);
}

beforeEach(() => {
  api.Save.mockReset().mockResolvedValue({});
  api.Load.mockReset();
  api.Suggest.mockReset();
  st().closeSession();
});
afterEach(() => vi.useRealTimers());

describe("keyboard map (loupe)", () => {
  it("moves with the arrows: pictures left/right, bursts up/down", () => {
    open(makeDoc({ setups: 1, bursts: 3, per: 3 }));
    expect(st().handleKey("ArrowRight")).toBe(true);
    expect(st().cursor).toBe(1);
    st().handleKey("ArrowLeft");
    st().handleKey("ArrowLeft"); // stays at the start
    expect(st().cursor).toBe(0);
    st().handleKey("ArrowDown");
    expect(st().cursor).toBe(3);
    st().handleKey("ArrowDown");
    st().handleKey("ArrowDown"); // the last burst stays put
    expect(st().cursor).toBe(6);
    st().handleKey("ArrowUp");
    expect(st().cursor).toBe(3);
  });

  it("P picks, X rejects (Shift keeps the loupe where it is), U unmarks", () => {
    open();
    st().handleKey("P", { shift: true });
    expect(st().doc?.items[0]?.state).toBe(PICKED);
    expect(st().cursor).toBe(0);
    st().handleKey("X", { shift: true });
    expect(st().doc?.items[0]?.state).toBe(REJECTED);
    st().handleKey("u");
    expect(st().doc?.items[0]?.state).toBe(NONE);
    expect(st().cursor).toBe(0);
  });

  it("P and X move on to the next undecided picture, skipping decided ones and wrapping round", () => {
    open(flatDoc(5));
    st().markAt(1, REJECTED);
    st().markAt(2, PICKED);
    st().handleKey("p");
    expect(st().doc?.items[0]?.state).toBe(PICKED);
    expect(st().cursor).toBe(3);
    st().handleKey("x");
    expect(st().doc?.items[3]?.state).toBe(REJECTED);
    expect(st().cursor).toBe(4);
    st().markAt(0, NONE);
    st().handleKey("p"); // the last undecided one is back at the start
    expect(st().cursor).toBe(0);
    st().handleKey("p"); // nothing left: stays
    expect(st().cursor).toBe(0);
  });

  it("Ctrl+Z takes back the last pick or reject and goes back to that picture", () => {
    open(flatDoc(4));
    st().handleKey("p");
    st().handleKey("x");
    expect(st().cursor).toBe(2);
    expect(st().handleKey("z", { ctrl: true })).toBe(true);
    expect(st().doc?.items[1]?.state).toBe(NONE);
    expect(st().cursor).toBe(1);
    st().handleKey("z", { ctrl: true });
    expect(st().doc?.items[0]?.state).toBe(NONE);
    expect(st().cursor).toBe(0);
    expect(st().handleKey("z", { ctrl: true })).toBe(false);
  });

  it("1-5 set stars and 0 clears", () => {
    open();
    for (const n of [1, 2, 3, 4, 5]) {
      st().handleKey(String(n));
      expect(st().doc?.items[0]?.stars).toBe(n);
    }
    st().handleKey("0");
    expect(st().doc?.items[0]?.stars).toBe(0);
  });

  it("Space picks and jumps to the next burst", () => {
    open(makeDoc({ setups: 1, bursts: 2, per: 3 }));
    st().handleKey("ArrowRight");
    st().handleKey(" ");
    expect(st().doc?.items[1]?.state).toBe(PICKED);
    expect(st().cursor).toBe(3);
  });

  it("N opens the note, Z toggles zoom to face, G the grid, C compare, Esc goes back", () => {
    open();
    st().handleKey("n");
    expect(st().noting).toBe(true);
    st().handleKey("Escape");
    expect(st().noting).toBe(false);
    st().handleKey("z");
    expect(st().zoomFace).toBe(true);
    st().handleKey("z");
    expect(st().zoomFace).toBe(false);
    st().handleKey("g");
    expect(st().mode).toBe("grid");
    st().handleKey("g");
    expect(st().mode).toBe("loupe");
    st().handleKey("c");
    expect(st().mode).toBe("compare");
    st().handleKey("Escape");
    expect(st().mode).toBe("loupe");
  });

  it("ignores keys it doesn't own and does nothing without a session", () => {
    open();
    expect(st().handleKey("q")).toBe(false);
    expect(st().handleKey("Escape")).toBe(false);
    st().closeSession();
    expect(st().handleKey("p")).toBe(false);
  });
});

describe("compare", () => {
  it("shows the burst, keys act on the focused pane and P marks the others not-this", () => {
    open(makeDoc({ setups: 1, bursts: 2, per: 3 }));
    st().handleKey("ArrowRight"); // picture 1
    st().handleKey("c");
    expect(st().compareSet).toEqual([0, 1, 2]);
    expect(st().compareFocus).toBe(1);
    st().handleKey("ArrowRight");
    expect(st().cursor).toBe(2);
    st().handleKey("x");
    expect(st().doc?.items[2]?.state).toBe(REJECTED);
    st().handleKey("ArrowLeft");
    st().handleKey("p");
    expect(
      st()
        .doc?.items.slice(0, 3)
        .map((i) => i.state),
    ).toEqual([NOT_THIS, PICKED, REJECTED]);
    // The next burst comes up to compare.
    expect(st().mode).toBe("compare");
    expect(st().compareSet).toEqual([3, 4, 5]);
    // Ctrl+Z brings the first compare back as it was.
    st().handleKey("z", { ctrl: true });
    expect(st().compareSet).toEqual([0, 1, 2]);
    expect(
      st()
        .doc?.items.slice(0, 3)
        .map((i) => i.state),
    ).toEqual([NONE, NONE, REJECTED]);
    st().handleKey("ArrowLeft");
    st().handleKey("x");
    st().handleKey("u");
    expect(st().doc?.items[0]?.state).toBe(NONE);
  });

  it("settling the last burst goes back to the loupe on the next undecided picture", () => {
    open(makeDoc({ setups: 1, bursts: 1, per: 3 }));
    st().handleKey("c");
    st().handleKey("p");
    expect(st().mode).toBe("loupe");
  });

  it("a lone picture compares with its neighbour", () => {
    open(flatDoc(5));
    st().handleKey("c");
    expect(st().compareSet).toEqual([0, 1]);
  });
});

describe("narrow flow", () => {
  it("asks picked - target questions, stops at the target and undo goes back one", async () => {
    open(makeDoc({ setups: 1, bursts: 4, per: 2, target: 5 }));
    for (let i = 0; i < 8; i++) st().markAt(i, PICKED);
    await st().startNarrow();
    expect(st().mode).toBe("narrow");
    expect(st().narrowTotal).toBe(3);
    await st().narrowChoose("a");
    expect(pickedCount(st().doc!)).toBe(7);
    await st().narrowChoose("b");
    await st().narrowUndo();
    expect(pickedCount(st().doc!)).toBe(7);
    expect(st().doc?.rounds).toHaveLength(1);
    await st().narrowChoose("a");
    expect(st().mode).toBe("narrow");
    await st().narrowChoose("a");
    expect(pickedCount(st().doc!)).toBe(5);
    expect(st().mode).toBe("loupe");
    expect(st().doc?.rounds).toHaveLength(3);
  });

  it("keys: left/right choose, U undoes, Escape stops", async () => {
    open(makeDoc({ setups: 1, bursts: 2, per: 2, target: 2 }));
    for (let i = 0; i < 4; i++) st().markAt(i, PICKED);
    await st().startNarrow();
    st().handleKey("ArrowLeft");
    await vi.waitFor(() => expect(pickedCount(st().doc!)).toBe(3));
    st().handleKey("u");
    await vi.waitFor(() => expect(pickedCount(st().doc!)).toBe(4));
    st().handleKey("Escape");
    expect(st().mode).toBe("loupe");
    expect(st().pair).toBeNull();
  });

  it("doesn't start when nothing is over target", async () => {
    open(makeDoc({ target: 5 }));
    st().markAt(0, PICKED);
    await st().startNarrow();
    expect(st().mode).toBe("loupe");
  });
});

describe("suggested to accepted", () => {
  it("Suggest shows suggestions, P accepts one, Accept all takes the rest", async () => {
    const doc = makeDoc({ target: 4 });
    open(doc);
    api.Suggest.mockResolvedValue({ ...doc, items: doc.items.map((it, i) => ({ ...it, state: i % 3 === 0 ? PickState.StateSuggested : it.state })) });
    await suggest();
    expect(api.Save).toHaveBeenCalledTimes(0); // nothing unsaved to flush
    const suggested = () => st().doc!.items.filter((i) => i.state === SUGGESTED).length;
    expect(suggested()).toBe(15);
    st().handleKey("p"); // item 0 is suggested
    expect(st().doc?.items[0]?.state).toBe(PICKED);
    expect(suggested()).toBe(14);
    st().acceptAll();
    expect(suggested()).toBe(0);
    expect(pickedCount(st().doc!)).toBe(15);
  });

  it("a Suggest that finds nothing new says so", async () => {
    const doc = makeDoc();
    open(doc);
    api.Suggest.mockResolvedValue(doc);
    await suggest();
    expect(st().suggestEmpty).toBe(true);
  });
});

describe("saving", () => {
  it("saves once, 600 ms after the last edit, with the whole document", async () => {
    vi.useFakeTimers();
    open();
    const stop = startAutosave();
    st().handleKey("p");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 100);
    st().handleKey("p");
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 100);
    expect(api.Save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(api.Save).toHaveBeenCalledTimes(1);
    const [id, doc] = api.Save.mock.calls[0] as [string, { items: Array<{ state: string }> }];
    expect(id).toBe("p1");
    expect(doc.items[0]?.state).toBe(PICKED);
    expect(doc.items[1]?.state).toBe(PICKED);
    expect(st().dirty).toBe(false);
    stop();
  });

  it("moving around doesn't save; stopping flushes what's pending", async () => {
    vi.useFakeTimers();
    open();
    const stop = startAutosave();
    st().handleKey("ArrowRight");
    await vi.advanceTimersByTimeAsync(2000);
    expect(api.Save).not.toHaveBeenCalled();
    st().handleKey("p");
    stop(); // unmount
    await vi.advanceTimersByTimeAsync(0);
    expect(api.Save).toHaveBeenCalledTimes(1);
  });

  it("an edit during a save is saved next; a failed save stays unsaved", async () => {
    open();
    st().handleKey("p");
    let release: () => void = () => undefined;
    api.Save.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const first = flushSave();
    await vi.waitFor(() => expect(api.Save).toHaveBeenCalledTimes(1));
    st().handleKey("ArrowRight");
    st().handleKey("p");
    expect(st().dirty).toBe(true);
    release();
    await first;
    await flushSave();
    expect(api.Save).toHaveBeenCalledTimes(2);
    api.Save.mockRejectedValueOnce(new Error("disk full"));
    st().handleKey("x");
    await flushSave();
    expect(st().dirty).toBe(true);
  });

  it("merging the server's analysis keeps edits and doesn't mark the document unsaved", async () => {
    const raw = makeDoc({ analyzed: 0 });
    open(raw);
    st().handleKey("p");
    usePicks.setState({ dirty: false });
    api.Load.mockResolvedValue(makeDoc({ analyzed: 77 }));
    expect(await reloadAnalysis()).toBe(true);
    expect(st().doc?.analyzed).toBe(77);
    expect(st().doc?.setups).toHaveLength(3);
    expect(st().doc?.items[0]?.state).toBe(PICKED);
    expect(st().dirty).toBe(false);
    api.Load.mockResolvedValue(makeDoc({ analyzed: 0 }));
    st().adoptAnalysis(makeDoc({ analyzed: 0 }));
    expect(await reloadAnalysis()).toBe(false);
  });
});

describe("This or this? (rank)", () => {
  /** Answers every question so that lower item numbers are better. */
  function answerAll() {
    for (let guard = 0; guard < 10000 && st().rankQ; guard++) {
      const q = st().rankQ;
      if (!q) break;
      st().handleKey(q.item < q.against ? "ArrowLeft" : "ArrowRight");
    }
  }

  it("R without a ranking shows the choice; choosing starts asking, with the loupe on the picture being placed", () => {
    open(flatDoc(12, 3));
    expect(st().handleKey("r")).toBe(true);
    expect(st().mode).toBe("rank");
    expect(st().doc?.rank).toBeFalsy();
    expect(st().rankQ).toBeNull();
    st().startRank(0);
    const q = st().rankQ;
    expect(q).not.toBeNull();
    expect(st().cursor).toBe(q?.item);
    expect(st().dirty).toBe(true);
  });

  it("ranks every picture, saves the answers and picks the top N (Ctrl+Z takes it back)", () => {
    const doc = flatDoc(12, 3);
    open(doc);
    st().startRank(0);
    answerAll();
    expect(st().rankDone).toBe(true);
    const rank = st().doc?.rank;
    expect(rank?.ranked).toEqual(Array.from({ length: 12 }, (_, i) => i));
    expect(rank?.answers.length).toBeGreaterThan(0);
    st().pickTopRanked(3);
    expect(pickedCount(st().doc!)).toBe(3);
    expect(
      st()
        .doc?.items.slice(0, 3)
        .every((it) => it.state === PICKED),
    ).toBe(true);
    st().stopRank();
    expect(st().handleKey("z", { ctrl: true })).toBe(true);
    expect(pickedCount(st().doc!)).toBe(0);
  });

  it("U takes back an answer and asks the same question again; Esc stops and R carries on", () => {
    open(flatDoc(8, 3));
    st().startRank(0);
    st().handleKey("ArrowRight");
    const q = st().rankQ;
    st().handleKey("ArrowLeft");
    expect(st().handleKey("u")).toBe(true);
    expect(st().rankQ).toEqual(q);
    const answers = st().doc?.rank?.answers;
    st().handleKey("Escape");
    expect(st().mode).toBe("loupe");
    st().handleKey("r");
    expect(st().mode).toBe("rank");
    expect(st().rankQ).toEqual(q);
    expect(st().doc?.rank?.answers).toBe(answers);
  });

  it("about the same puts the picture straight below the one it was shown with", () => {
    open(flatDoc(5, 2));
    st().startRank(0);
    const q = st().rankQ!;
    st().handleKey("ArrowDown");
    const ranked = st().doc!.rank!.inGroup[0]!;
    expect(ranked.indexOf(q.item)).toBe(ranked.indexOf(q.against) + 1);
  });

  it("ranks within setups first, then across them; Best of each setup picks every setup's #1", () => {
    const doc = makeDoc({ setups: 3, bursts: 2, per: 2 });
    open(doc);
    st().startRank(0);
    const setupOf = (i: number) => st().doc!.items[i]!.setup;
    let sawMerge = false;
    for (let guard = 0; guard < 10000 && st().rankQ; guard++) {
      const q = st().rankQ!;
      if (q.stage === "merge") sawMerge = true;
      else {
        expect(sawMerge).toBe(false);
        expect(setupOf(q.item)).toBe(setupOf(q.against));
      }
      st().handleKey(q.item < q.against ? "ArrowLeft" : "ArrowRight");
    }
    expect(sawMerge).toBe(true);
    expect(st().rankDone).toBe(true);
    const rank = st().doc!.rank!;
    expect(rank.ranked).toEqual(Array.from({ length: 12 }, (_, i) => i));
    st().pickBestOfEachSetup(1);
    expect(pickedCount(st().doc!)).toBe(3);
    expect(rank.inGroup.map((g) => st().doc!.items[g[0]!]!.state)).toEqual([PICKED, PICKED, PICKED]);
  });

  it("rankSetup switches to another setup (Undo takes it back) and starts a ranking when there is none", () => {
    open(makeDoc({ setups: 3, bursts: 2, per: 2 }));
    expect(st().doc?.rank).toBeFalsy();
    st().rankSetup(2);
    expect(st().mode).toBe("rank");
    expect(st().doc?.rank?.answers).toBe("@2;");
    expect(st().rankQ?.setup).toBe(2);
    expect(st().rankSetups.map((p) => p.current)).toEqual([false, false, true]);
    st().rankSetup(2); // already there: nothing changes
    expect(st().doc?.rank?.answers).toBe("@2;");
    st().rankSetup(9); // no such setup
    expect(st().doc?.rank?.answers).toBe("@2;");
    st().rankUndo();
    expect(st().doc?.rank?.answers).toBe("");
    expect(st().rankQ?.setup).toBe(0);
    st().rankSetup(1);
    expect(st().rankQ?.setup).toBe(1);
    expect(st().rankSetups[1]?.current).toBe(true);
  });

  it("starts from what earlier sessions ranked, without asking it again", () => {
    const doc = { ...flatDoc(6, 2), known: [[5, 4, 3, 2, 1, 0]] };
    open(doc);
    st().startRank(0);
    expect(st().rankDone).toBe(true);
    expect(st().doc!.rank!.inGroup[0]).toEqual([5, 4, 3, 2, 1, 0]);
    expect(st().doc!.rank!.answers).toBe("");
  });

  it("rounds: picks a pool, drags the new pictures into order, Enter answers, U takes the whole round back", () => {
    open(flatDoc(10, 3));
    st().setRankPool(4);
    st().startRank(0);
    const q = st().rankQ!;
    expect(q.round?.cards).toHaveLength(4);
    expect(st().doc?.rank?.pool).toBe(4);
    const before = st().roundOrder!;
    // The picture being placed starts among the ranked ones; arrows move it.
    st().selectRoundCard(0);
    st().handleKey("ArrowLeft");
    st().handleKey("ArrowLeft");
    expect(st().roundOrder![0]).toBe(0);
    // A ranked card can't be moved.
    const anchor = q.round!.free + 1;
    st().moveRoundCard(anchor, 0);
    expect(st().roundOrder![0]).toBe(0);
    expect(before).toHaveLength(4);
    expect(st().handleKey("Enter")).toBe(true);
    expect(st().doc?.rank?.answers).toMatch(/^<\d{4}>$/);
    st().handleKey("u");
    expect(st().doc?.rank?.answers).toBe("");
    // Back to pairs: letters again.
    st().setRankPool(2);
    expect(st().rankQ?.round).toBeNull();
    st().handleKey("ArrowLeft");
    expect(st().doc?.rank?.answers).toBe("b");
  });

  it("resumes from a saved document by replaying its answers", () => {
    const doc = flatDoc(10, 3);
    open(doc);
    st().startRank(0);
    for (let k = 0; k < 6; k++) st().handleKey("ArrowLeft");
    const saved = JSON.parse(JSON.stringify(st().doc)) as typeof doc;
    const q = st().rankQ;
    st().closeSession();
    open(saved);
    st().startRank();
    expect(st().rankQ).toEqual(q);
  });

  it("start over throws the ranking away", () => {
    open(flatDoc(6, 2));
    st().startRank(0);
    st().resetRank();
    expect(st().doc?.rank).toBeNull();
    expect(st().mode).toBe("loupe");
  });
});

describe("elimination", () => {
  const OPTS = { target: 5, heatSize: 24, leaveOutRejected: true };
  const bigDoc = () => makeDoc({ setups: 3, bursts: 10, per: 3, target: 5 }); // 3 sets of 30

  /** Keeps the first `n` cards of the heat on screen. */
  const keepFirst = (n: number) => {
    const h = st().elimHeat!;
    st().elimAll(false);
    h.items.slice(0, n).forEach((i) => st().elimToggle(i));
  };

  /** Plays the elimination to its end, keeping each heat's quota, until `stop` says so. */
  const play = (stop: () => boolean = () => false) => {
    for (let guard = 0; guard < 2000 && !stop(); guard++) {
      const s = st();
      if (s.elimState?.stage === "done") return;
      if (!s.elimHeat) {
        s.elimContinue();
        continue;
      }
      keepFirst(s.elimHeat.stage === "final" ? 5 : Math.max(1, s.elimHeat.quota));
      st().submitHeat();
    }
  };

  function start(doc = bigDoc()) {
    open(doc);
    st().startElimMode();
    st().newElim(OPTS);
  }

  it("E opens the mode: the start screen when there is no elimination", () => {
    open(bigDoc());
    expect(st().handleKey("E")).toBe(true);
    expect(st().mode).toBe("elim");
    expect(st().elimNew).toBe(true);
    expect(st().elimHeat).toBeNull();
  });

  it("a going elimination is not entered on open, and E resumes it", () => {
    start();
    st().submitHeat();
    const saved = st().doc!;
    st().closeSession();
    expect(st().elimState).toBeNull();
    open(saved);
    expect(st().mode).toBe("loupe");
    expect(st().elimHeat).toBeNull();
    st().handleKey("e");
    expect(st().mode).toBe("elim");
    expect(st().elimNew).toBe(false);
    expect(st().elimHeat?.index).toBe(2);
  });

  it("starts with the sets' first heat and every card kept (a set round keeps half)", () => {
    start();
    expect(st().mode).toBe("elim");
    expect(st().elimNew).toBe(false);
    const h = st().elimHeat!;
    expect(h.stage).toBe("sets");
    expect(h.cohort).toBe(0);
    expect(st().elimKept).toEqual(h.items);
    expect(st().elimState?.stage).toBe("sets");
    expect(st().dirty).toBe(true);
  });

  it("defaults: all kept when the quota is half or more, none otherwise, none in the final", async () => {
    const { defaultKept } = await import("./store");
    const base = { round: 1, cohort: 0, index: 1, count: 1, roundSize: 10, roundKeep: 5 };
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(defaultKept({ ...base, stage: "merge", items, quota: 4 })).toEqual(items);
    expect(defaultKept({ ...base, stage: "merge", items, quota: 3 })).toEqual([]);
    expect(defaultKept({ ...base, stage: "sets", items, quota: 1 })).toEqual(items);
    expect(defaultKept({ ...base, stage: "final", items, quota: 8 })).toEqual([]);
  });

  it("judging a heat brings the next one, and a mid-round set carries on", () => {
    start();
    const first = st().elimHeat!;
    keepFirst(first.quota);
    expect(st().elimKept.length).toBe(first.quota);
    st().submitHeat();
    const second = st().elimHeat!;
    expect(second.cohort).toBe(0);
    expect(second.index).toBe(2);
    expect(second.items).not.toEqual(first.items);
    expect(st().doc?.elim?.entries.length).toBe(1);
    expect(st().elimFocus).toBe(0);
    // a problem (nothing kept of the last heat of a one-heat round) doesn't submit
    st().elimAll(false);
    st().submitHeat();
    expect(st().doc?.elim?.entries.length).toBe(2); // not the last heat of the round: allowed
  });

  it("elimChoose picks the set to judge, a settled or unknown one is ignored", () => {
    start();
    st().elimChoose(2);
    expect(st().elimPrefer).toBe(2);
    expect(st().elimHeat?.cohort).toBe(2);
    st().elimChoose(9);
    expect(st().elimPrefer).toBe(2);
    // judging uses the chosen set; once its round is done the round-robin returns
    play(() => st().elimHeat?.cohort !== 2);
    expect(st().elimPrefer).toBe(-1);
    expect(st().elimHeat?.cohort).toBe(0);
  });

  it("toggle, all in, all out and the focus work on the heat on screen", () => {
    start();
    const items = st().elimHeat!.items;
    st().elimAll(false);
    expect(st().elimKept).toEqual([]);
    st().elimToggle(items[2]!);
    st().elimToggle(items[0]!);
    expect(st().elimKept).toEqual([items[0], items[2]]);
    st().elimToggle(items[0]!);
    expect(st().elimKept).toEqual([items[2]]);
    st().elimToggle(-5); // not in the heat
    expect(st().elimKept).toEqual([items[2]]);
    st().elimAll(true);
    expect(st().elimKept).toEqual(items);
    st().elimMoveFocus(5);
    expect(st().elimFocus).toBe(5);
    st().elimMoveFocus(-50);
    expect(st().elimFocus).toBe(0);
    st().elimMoveFocus(500);
    expect(st().elimFocus).toBe(items.length - 1);
  });

  it("undo takes back the last heat and brings back its kept cards", () => {
    start();
    const first = st().elimHeat!;
    keepFirst(3);
    const kept = st().elimKept.slice();
    st().submitHeat();
    st().elimAll(false);
    st().elimUndo();
    expect(st().doc?.elim?.entries.length).toBe(0);
    expect(st().elimHeat).toEqual(first);
    expect(st().elimKept).toEqual(kept);
    st().elimUndo(); // nothing left to undo
    expect(st().elimHeat).toEqual(first);
  });

  it("a break card shows between the sets and the merge, and Continue goes on", () => {
    start();
    expect(st().elimBreakSeen).toBe("");
    st().elimSkipToMerge();
    expect(st().elimState?.stage).toBe("merge");
    expect(st().elimHeat).toBeNull(); // the break "merge:1"
    st().elimContinue();
    expect(st().elimBreakSeen).toBe("merge:1");
    expect(st().elimHeat?.stage).toBe("merge");
    // undo the jump: back in the sets, the break is forgotten
    st().elimUndo();
    expect(st().elimState?.stage).toBe("sets");
    expect(st().elimBreakSeen).toBe("");
    expect(st().elimHeat?.stage).toBe("sets");
  });

  it("Go to the final goes straight to it", () => {
    start();
    st().elimSkipToMerge();
    st().elimToFinal();
    expect(st().elimState?.stage).toBe("final");
    expect(st().elimHeat?.stage).toBe("final");
    expect(st().elimKept).toEqual([]);
    expect(st().elimHeat?.quota).toBe(5);
  });

  it("the target and the heat size change the schedule from there", () => {
    start();
    st().setElimHeatSize(12);
    expect(st().doc?.elim?.heatSize).toBe(12);
    expect(st().elimHeat!.items.length).toBeLessThanOrEqual(12);
    st().setElimHeatSize(1000);
    expect(st().doc?.elim?.heatSize).toBe(48);
    st().elimSkipToMerge();
    st().elimToFinal();
    st().elimToggle(st().elimHeat!.items[0]!);
    st().setElimTarget(8);
    expect(st().doc?.elim?.target).toBe(8);
    expect(st().elimHeat?.quota).toBe(8);
    expect(st().elimKept.length).toBe(1); // the toggles stay on the same cards
  });

  it("the final applies the result, and Ctrl+Z restores every state", () => {
    start();
    play();
    expect(st().elimState?.stage).toBe("done");
    const doc = st().doc!;
    expect(doc.elim?.done).toBeGreaterThan(0);
    expect(pickedCount(doc)).toBe(5);
    expect(doc.items.filter((it) => it.state === NOT_THIS).length).toBe(85);
    expect(st().elimHeat).toBeNull();
    expect(st().handleKey("z", { ctrl: true })).toBe(true);
    expect(pickedCount(st().doc!)).toBe(0);
    expect(st().doc!.items.every((it) => it.state === NONE)).toBe(true);
    expect(st().doc!.elim?.done).toBeGreaterThan(0); // the elimination itself stays
  });

  it("rejected pictures stay rejected and, when left out, are untouched", () => {
    const doc = bigDoc();
    doc.items[0] = { ...doc.items[0]!, state: REJECTED };
    start(doc);
    expect(st().doc!.elim!.groups.flat()).not.toContain(0);
    play();
    expect(st().doc!.items[0]!.state).toBe(REJECTED);
    expect(pickedCount(st().doc!)).toBe(5);
  });

  it("Reopen the final (U) takes the result back with it", () => {
    start();
    play();
    expect(pickedCount(st().doc!)).toBe(5);
    st().elimUndo();
    expect(st().elimState?.stage).toBe("final");
    expect(pickedCount(st().doc!)).toBe(0);
    expect(st().doc!.elim?.done).toBe(0);
    expect(st().elimHeat?.stage).toBe("final");
    expect(st().elimKept.length).toBe(5);
    expect(st().undoMarks.length).toBe(0);
  });

  it("stopping goes back to the loupe, on the first winner when done", () => {
    start();
    st().stopElim();
    expect(st().mode).toBe("loupe");
    expect(st().doc?.elim?.entries.length).toBe(0); // progress stays in the document
    st().startElimMode();
    expect(st().mode).toBe("elim");
    expect(st().elimHeat).not.toBeNull();
    play();
    const winner = Math.min(...st().elimState!.alive);
    st().stopElim();
    expect(st().cursor).toBe(winner);
  });

  it("a finished elimination shows the start screen on the next E", () => {
    start();
    play();
    st().stopElim();
    st().handleKey("e");
    expect(st().elimNew).toBe(true);
  });

  it("the keys", () => {
    start();
    usePicks.setState({ elimCols: 4 });
    const items = st().elimHeat!.items;
    expect(st().handleKey("ArrowRight")).toBe(true);
    expect(st().elimFocus).toBe(1);
    st().handleKey("ArrowDown");
    expect(st().elimFocus).toBe(5);
    st().handleKey("ArrowUp");
    st().handleKey("ArrowLeft");
    expect(st().elimFocus).toBe(0);
    st().handleKey("o");
    expect(st().elimKept).toEqual([]);
    st().handleKey(" ");
    expect(st().elimKept).toEqual([items[0]]);
    st().handleKey("i");
    expect(st().elimKept).toEqual(items);
    st().handleKey("Enter");
    expect(st().doc?.elim?.entries.length).toBe(1);
    st().handleKey("Backspace");
    expect(st().doc?.elim?.entries.length).toBe(0);
    st().handleKey("m");
    expect(st().elimState?.stage).toBe("merge");
    // a break card: Enter continues, Shift+F goes to the final
    expect(st().elimHeat).toBeNull();
    st().handleKey("Enter");
    expect(st().elimHeat?.stage).toBe("merge");
    st().handleKey("u"); // undo the jump
    expect(st().elimState?.stage).toBe("sets");
    st().handleKey("m");
    st().handleKey("F", { shift: true });
    expect(st().elimHeat?.stage).toBe("final");
    st().handleKey("Escape");
    expect(st().mode).toBe("loupe");
  });

  it("Z toggles the peek and the preference persists", () => {
    start();
    localStorage.clear();
    expect(st().peek).toBe(true);
    st().handleKey("z");
    expect(st().peek).toBe(false);
    expect(localStorage.getItem("picks.elimPeek")).toBe("0");
    st().togglePeek();
    expect(st().peek).toBe(true);
    expect(localStorage.getItem("picks.elimPeek")).toBe("1");
    st().setPeekZoom(20);
    expect(st().peekZoom).toBe(8);
    expect(localStorage.getItem("picks.elimPeekZoom")).toBe("8");
    st().setPeekZoom(0.2);
    expect(st().peekZoom).toBe(1);
  });

  it("closing the session resets the elimination state", () => {
    start();
    st().closeSession();
    expect(st().elimHeat).toBeNull();
    expect(st().elimState).toBeNull();
    expect(st().elimPrefer).toBe(-1);
    expect(st().elimNew).toBe(false);
  });

  it("the stage's actions are bridged", () => {
    for (const a of ["startElimMode", "elimToggle", "elimAll", "elimMoveFocus", "elimChoose", "submitHeat", "elimUndo", "elimContinue", "elimSkipToMerge", "elimToFinal", "setElimTarget", "setElimHeatSize", "stopElim", "togglePeek", "setPeekZoom"])
      expect(BRIDGED_ACTIONS).toContain(a);
    expect(BRIDGED_ACTIONS).not.toContain("newElim");
  });
});
