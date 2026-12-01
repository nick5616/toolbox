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
import { usePicks } from "./store";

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
