import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PicksService: { Save: vi.fn().mockResolvedValue({}) },
    FilesService: { ImageThumb: vi.fn().mockResolvedValue("data:image/jpeg;base64,AAAA"), PickWith: vi.fn(), Stat: vi.fn() },
    MediaService: { URLFor: vi.fn(async (p: string) => `/media/t/${p}`) },
  };
});

// The pure engine is WP-A's; these tests drive the UI with hand-built states.
vi.mock("./elim", async (orig) => {
  const actual = await orig<typeof import("./elim")>();
  return {
    ...actual,
    elimGroups: vi.fn(),
    planFor: vi.fn(),
    judgeProblem: vi.fn(() => ""),
    canSkipToMerge: vi.fn(() => true),
    canGoToFinal: vi.fn(() => true),
    winners: vi.fn(() => []),
  };
});

import { ClickInHost } from "@/components";
import * as elimMod from "./elim";
import type { Elim, ElimState, GroupState, Heat } from "./elim";
import { Bottom } from "./Bar";
import { Elimination, breakText, keepFraction, setName } from "./Elimination";
import { flatDoc, makeDoc } from "./fixtures";
import { peekFits, peekPlacement, pictureAt, containRect, zoomText } from "./Peek";
import { usePicks } from "./store";
import { fitCards } from "./ThisOrThis";

const m = vi.mocked(elimMod);

beforeEach(() => {
  window.localStorage.clear();
  usePicks.getState().closeSession();
  m.judgeProblem.mockReturnValue("");
  m.canSkipToMerge.mockReturnValue(true);
  m.canGoToFinal.mockReturnValue(true);
  m.winners.mockReturnValue([]);
});
afterEach(() => usePicks.getState().closeSession());

// ---- hand-built states ----

function elimOf(over: Partial<Elim> = {}): Elim {
  return { version: 1, groups: [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]], setups: [0, 1], target: 3, heatSize: 24, entries: [], started: 1, done: 0, ...over };
}

function group(g: number, over: Partial<GroupState> = {}): GroupState {
  return { g, setup: g, size: 6, alive: 6, share: 3, round: 1, midRound: false, settled: false, ...over };
}

function stateOf(over: Partial<ElimState> = {}): ElimState {
  return { stage: "sets", alive: Array.from({ length: 12 }, (_, i) => i), groups: [group(0), group(1)], mergeRound: 0, cohorts: [], lastGroup: -1, journey: [12, 12], ...over };
}

function heatOf(items: number[], over: Partial<Heat> = {}): Heat {
  return { stage: "sets", round: 1, cohort: 0, index: 1, count: 1, items, quota: Math.ceil(items.length / 2), roundSize: items.length, roundKeep: Math.ceil(items.length / 2), ...over };
}

interface Opts {
  elim?: Partial<Elim>;
  state?: Partial<ElimState>;
  heat?: Heat | null;
  kept?: number[];
  n?: number;
}

/** Puts the store in the elimination mode on a heat (or a break when `heat` is null). */
function showHeat(o: Opts = {}) {
  const doc = flatDoc(Math.max(o.n ?? 24, 12));
  const items = Array.from({ length: Math.min(o.n ?? 12, doc.items.length) }, (_, i) => i);
  const heat = o.heat === undefined ? heatOf(items) : o.heat;
  act(() => usePicks.getState().openDoc("p1", doc));
  act(() =>
    usePicks.setState({
      doc: { ...doc, elim: elimOf(o.elim) },
      mode: "elim",
      elimNew: false,
      elimState: stateOf(o.state),
      elimHeat: heat,
      elimKept: o.kept ?? items.slice(0, Math.ceil(items.length / 2)),
      elimFocus: 0,
    }),
  );
}

/** Gives every element a size so the layout (and the peek's half of the stage) has room. */
function sized(w = 936, h = 420) {
  const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  const rect = Element.prototype.getBoundingClientRect;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => w });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => h });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
    if (this.hasAttribute("data-elim-img")) return box(10, 10, 100, 70);
    if (this.getAttribute("data-testid") === "elim-stage") return box(0, 0, w, h);
    return box(0, 0, 0, 0);
  };
  return () => {
    // jsdom defines these on Element.prototype, so without an own descriptor we just remove ours.
    if (cw) Object.defineProperty(HTMLElement.prototype, "clientWidth", cw);
    else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    if (ch) Object.defineProperty(HTMLElement.prototype, "clientHeight", ch);
    else Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
    Element.prototype.getBoundingClientRect = rect;
  };
}

// ---- start screen ----

describe("start screen", () => {
  beforeEach(() => {
    m.elimGroups.mockImplementation((_doc, leaveOut) => ({
      groups: leaveOut ? [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]] : [[0, 1, 2, 3, 4, 5, 12], [6, 7, 8, 9, 10, 11]],
      setups: [0, 1],
    }));
    m.planFor.mockImplementation((sizes, target) => {
      const total = sizes.reduce((a, b) => a + b, 0);
      return [total, 8, target * 2, target];
    });
    const doc = flatDoc(14, 3);
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() => usePicks.setState({ mode: "elim", elimNew: true }));
  });

  it("shows the plan, which follows the target and the checkbox", async () => {
    render(<Elimination />);
    expect(screen.getByTestId("elim-plan-sets").textContent).toBe("2 sets, each halved until it's down to its share: 12 → about 8");
    expect(screen.getByTestId("elim-plan-merge").textContent).toBe("Then the sets merge into bigger rounds, cutting less each time: 8 → 6 → 3");
    const field = screen.getByRole("spinbutton", { name: "Picks at the end" });
    await userEvent.clear(field);
    await userEvent.type(field, "4");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByTestId("elim-plan-merge").textContent).toContain("8 → 8 → 4");
    await userEvent.click(screen.getByRole("checkbox", { name: "Leave out rejected pictures" }));
    expect(m.elimGroups).toHaveBeenLastCalledWith(expect.anything(), false);
    expect(screen.getByTestId("elim-plan-sets").textContent).toContain("13 → about 8");
  });

  it("Start calls newElim with the chosen options", async () => {
    const newElim = vi.fn();
    act(() => usePicks.setState({ newElim }));
    render(<Elimination />);
    await userEvent.click(screen.getByRole("radio", { name: "36" }));
    await userEvent.click(screen.getByRole("button", { name: /Start/ }));
    expect(newElim).toHaveBeenCalledWith({ target: 3, heatSize: 36, leaveOutRejected: true });
  });

  it("offers 12, 24, 36 and 48 cards per heat with 24 chosen", () => {
    render(<Elimination />);
    const radios = screen.getAllByRole("radio").map((r) => r.textContent);
    expect(radios).toEqual(["12", "24", "36", "48"]);
    expect(screen.getByRole("radio", { name: "24" }).getAttribute("aria-checked")).toBe("true");
  });

  it("warns that starting again drops an elimination in progress", () => {
    act(() => usePicks.setState({ doc: { ...usePicks.getState().doc!, elim: elimOf() } }));
    render(<Elimination />);
    expect(screen.getByTestId("elim-restart-note").textContent).toContain("Starting again drops the elimination in progress.");
  });

  it("Cancel goes back to the elimination in progress, or the loupe when there is none", async () => {
    const { unmount } = render(<Elimination />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(usePicks.getState().mode).toBe("loupe");
    unmount();
    act(() => usePicks.setState({ mode: "elim", elimNew: true, doc: { ...usePicks.getState().doc!, elim: elimOf() } }));
    render(<Elimination />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(usePicks.getState().elimNew).toBe(false);
  });
});

// ---- a heat ----

describe("a heat", () => {
  it("renders checkbox cards with their state and toggles on click", async () => {
    const toggle = vi.fn();
    act(() => usePicks.setState({ elimToggle: toggle }));
    showHeat({ n: 12, kept: [0, 1, 2, 3, 4, 5] });
    act(() => usePicks.setState({ elimToggle: toggle }));
    render(<Elimination />);
    const cards = screen.getAllByRole("checkbox");
    expect(cards).toHaveLength(12);
    expect(cards[0]!.getAttribute("aria-checked")).toBe("true");
    expect(cards[0]!.getAttribute("aria-label")).toMatch(/, in$/);
    expect(cards[11]!.getAttribute("aria-checked")).toBe("false");
    expect(cards[11]!.getAttribute("aria-label")).toMatch(/, out$/);
    expect(screen.getByRole("group", { name: /Heat 1 of 1, 12 pictures/ })).toBeTruthy();
    await userEvent.click(cards[11]!);
    expect(toggle).toHaveBeenCalledWith(11);
    expect(usePicks.getState().elimFocus).toBe(11);
  });

  it("says what to do, the quota, the kept count and the heat number", () => {
    showHeat({ n: 12, kept: [0, 1, 2, 3, 4], heat: heatOf(Array.from({ length: 12 }, (_, i) => i), { index: 2, count: 3, quota: 6 }) });
    render(<Elimination />);
    expect(screen.getByTestId("elim-help").textContent).toContain("Click the ones that go on; the rest are out.");
    expect(screen.getByTestId("elim-heat").textContent).toBe("Heat 2 of 3");
    expect(screen.getByTestId("elim-quota").textContent).toBe("Keep about 6 of 12");
    expect(screen.getByTestId("elim-kept").textContent).toBe("5 kept");
    expect(screen.getByTestId("elim-kept").hasAttribute("data-near")).toBe(true);
    expect(screen.getByTestId("elim-progress").textContent).toContain("12 → 12 left · 2 sets · 0 settled");
    expect(screen.getByRole("button", { name: /Keep these 5/ })).toBeTruthy();
  });

  it("submits when allowed, and a disabled submit gives its reason", async () => {
    const submit = vi.fn();
    showHeat({ n: 12 });
    act(() => usePicks.setState({ submitHeat: submit }));
    const { unmount } = render(<Elimination />);
    await userEvent.click(screen.getByTestId("elim-submit"));
    expect(submit).toHaveBeenCalledTimes(1);
    unmount();
    m.judgeProblem.mockReturnValue("A heat can't leave nobody in.");
    showHeat({ n: 12, kept: [] });
    act(() => usePicks.setState({ submitHeat: submit }));
    render(<Elimination />);
    const btn = screen.getByTestId("elim-submit");
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("data-tip")).toBe("A heat can't leave nobody in.");
    await userEvent.click(btn);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("All in, All out, Undo and Stop call the store", async () => {
    const all = vi.fn();
    const undo = vi.fn();
    const stop = vi.fn();
    showHeat({ n: 12, elim: { entries: [{ kind: "heat" as never, cards: [0], out: [], at: 1 }] } });
    act(() => usePicks.setState({ elimAll: all, elimUndo: undo, stopElim: stop }));
    render(<Elimination />);
    await userEvent.click(screen.getByRole("button", { name: /All in/ }));
    await userEvent.click(screen.getByRole("button", { name: /All out/ }));
    await userEvent.click(screen.getByRole("button", { name: /Undo/ }));
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(all.mock.calls).toEqual([[true], [false]]);
    expect(undo).toHaveBeenCalled();
    expect(stop).toHaveBeenCalled();
  });

  it("More offers Skip to merging, Go to the final and Cards per heat", async () => {
    const skip = vi.fn();
    const size = vi.fn();
    showHeat({ n: 12 });
    act(() => usePicks.setState({ elimSkipToMerge: skip, setElimHeatSize: size }));
    render(
      <ClickInHost>
        <Elimination />
      </ClickInHost>,
    );
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: /Go to the final/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("menuitem", { name: /Skip to merging/ }));
    expect(skip).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Cards per heat: 36/ }));
    expect(size).toHaveBeenCalledWith(36);
  });

  it("Skip to merging is disabled in the menu when it isn't allowed", async () => {
    m.canSkipToMerge.mockReturnValue(false);
    showHeat({ n: 12 });
    render(<Elimination />);
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitem", { name: /Skip to merging/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("double-click opens the loupe on the picture and keeps the progress", async () => {
    showHeat({ n: 12 });
    render(<Elimination />);
    await userEvent.dblClick(screen.getAllByRole("checkbox")[4]!);
    expect(usePicks.getState().mode).toBe("loupe");
    expect(usePicks.getState().cursor).toBe(4);
    expect(usePicks.getState().doc?.elim).toBeTruthy();
  });

  it("the set chooser lists the sets and chooses one", async () => {
    const choose = vi.fn();
    showHeat({
      n: 12,
      state: { groups: [group(0, { alive: 5, round: 2, midRound: false }), group(1, { alive: 3, settled: true })] },
      heat: heatOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], { round: 2 }),
    });
    act(() => usePicks.setState({ elimChoose: choose }));
    render(
      <ClickInHost>
        <Elimination />
      </ClickInHost>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Set: Setup 1 · round 2/ }));
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("5 / 6");
    expect(items[1]!.getAttribute("aria-disabled")).toBe("true");
    expect(items[1]!.textContent).toContain("settled");
    await userEvent.click(items[0]!);
    expect(choose).toHaveBeenCalledWith(0);
  });

  it("a merge heat says the round and the cohort, and lists the cohorts", async () => {
    const choose = vi.fn();
    showHeat({
      n: 12,
      state: { stage: "merge", mergeRound: 2, cohorts: [[0], [1]], journey: [24, 12, 12] },
      heat: heatOf(Array.from({ length: 12 }, (_, i) => i), { stage: "merge", round: 2, cohort: 1 }),
    });
    act(() => usePicks.setState({ elimChoose: choose }));
    render(
      <ClickInHost>
        <Elimination />
      </ClickInHost>,
    );
    expect(screen.getByText("Merge round 2 · cohort 2 of 2")).toBeTruthy();
    expect(screen.getByTestId("elim-progress").textContent).toContain("24 → 12 → 12 left · merge round 2");
    await userEvent.click(screen.getByRole("button", { name: "Cohorts" }));
    await userEvent.click(screen.getAllByRole("menuitem")[0]!);
    expect(choose).toHaveBeenCalledWith(0);
  });

  it("shows the note after a set round for a moment", () => {
    vi.useFakeTimers();
    try {
      showHeat({ n: 12, state: { groups: [group(0, { alive: 6 }), group(1)] } });
      render(<Elimination />);
      expect(screen.queryByTestId("elim-note")).toBeNull();
      act(() => usePicks.setState({ elimState: stateOf({ groups: [group(0, { alive: 3, round: 2 }), group(1)] }) }));
      expect(screen.getByTestId("elim-note").textContent).toBe("Setup 1: 6 → 3");
      act(() => void vi.advanceTimersByTime(3100));
      expect(screen.queryByTestId("elim-note")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---- breaks ----

describe("break cards", () => {
  it("the first merge round says the sets are done; Continue goes on", async () => {
    const cont = vi.fn();
    showHeat({ heat: null, state: { stage: "merge", mergeRound: 1, journey: [1284, 80], alive: Array.from({ length: 80 }, (_, i) => i) }, elim: { target: 20 } });
    act(() => usePicks.setState({ elimContinue: cont }));
    render(<Elimination />);
    expect(screen.getByTestId("elim-break").textContent).toContain("Sets done · 1,284 → 80");
    expect(screen.getByTestId("elim-break").textContent).toContain("Now they meet: pairs of sets, about half go on");
    await userEvent.click(screen.getByRole("button", { name: /Continue/ }));
    expect(cont).toHaveBeenCalled();
  });

  it("a later merge round offers Go to the final", async () => {
    const toFinal = vi.fn();
    showHeat({ heat: null, state: { stage: "merge", mergeRound: 2, journey: [1284, 80, 40], alive: Array.from({ length: 40 }, (_, i) => i) }, elim: { target: 20 } });
    act(() => usePicks.setState({ elimToFinal: toFinal }));
    render(<Elimination />);
    expect(screen.getByTestId("elim-break").textContent).toContain("Merge round 1 done · 80 → 40");
    expect(screen.getByTestId("elim-break").textContent).toContain("Next: groups of 4 sets, about ⅔ go on");
    await userEvent.click(screen.getByRole("button", { name: /Go to the final/ }));
    expect(toFinal).toHaveBeenCalled();
  });

  it("the final break names the target", () => {
    showHeat({ heat: null, state: { stage: "final", mergeRound: 3, journey: [1284, 80, 40, 27], alive: Array.from({ length: 27 }, (_, i) => i) }, elim: { target: 20 } });
    render(<Elimination />);
    expect(screen.getByTestId("elim-break").textContent).toContain("The final · 27 left");
    expect(screen.getByTestId("elim-break").textContent).toContain("Choose the 20 who go through");
    expect(screen.queryByRole("button", { name: /Go to the final/ })).toBeNull();
  });

  it("break text helpers", () => {
    expect(keepFraction(2)).toBe("⅔");
    expect(keepFraction(3)).toBe("¾");
    expect(keepFraction(9)).toBe("9/10");
    expect(breakText("merge", 3, [100, 50, 30], 20, 5).line).toBe("Next: groups of 8 sets, about ¾ go on");
    expect(setName({ setups: [{ id: 0, name: "Window light", items: [] }] }, 0)).toBe("Window light");
    expect(setName({ setups: [] }, 2)).toBe("Setup 3");
    expect(setName({ setups: [] }, -1)).toBe("Not in a setup");
  });
});

// ---- the final and the result ----

describe("the final", () => {
  const finalHeat = (n: number) => heatOf(Array.from({ length: n }, (_, i) => i), { stage: "final", round: 3, quota: 3 });

  it("has a Let n through stepper and a Let these n through button", async () => {
    const setTarget = vi.fn();
    showHeat({ n: 12, heat: finalHeat(12), kept: [0, 1, 2, 3], state: { stage: "final", mergeRound: 3, journey: [24, 12, 12] }, elim: { target: 3 } });
    act(() => usePicks.setState({ setElimTarget: setTarget }));
    render(<Elimination />);
    expect(screen.getByTestId("elim-help").textContent).toContain("Choose who goes through.");
    expect(screen.getByRole("button", { name: /Let these 4 through/ })).toBeTruthy();
    expect(screen.getByTestId("elim-kept").textContent).toBe("4 kept");
    const stepper = screen.getByRole("spinbutton", { name: "Let this many through" });
    expect(stepper.getAttribute("aria-valuenow")).toBe("3");
    await userEvent.click(screen.getByRole("button", { name: "Increase" }));
    expect(setTarget).toHaveBeenCalledWith(4);
  });

  it("scrolls when the final has more than 48 pictures", () => {
    showHeat({ n: 60, heat: finalHeat(60), kept: [], state: { stage: "final", mergeRound: 3, journey: [100, 60, 60] } });
    render(<Elimination />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(60);
    expect(screen.getByTestId("elim-stage").hasAttribute("data-scroll")).toBe(true);
  });

  it("the result lists the winners and the journey", async () => {
    m.winners.mockReturnValue([2, 5, 7]);
    const doc = flatDoc(12);
    const stop = vi.fn();
    const undo = vi.fn();
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() =>
      usePicks.setState({
        doc: { ...doc, elim: elimOf({ done: 9, target: 3 }) },
        mode: "elim",
        elimNew: false,
        elimHeat: null,
        elimState: stateOf({ stage: "done", journey: [1284, 80, 40, 27, 3] }),
        stopElim: stop,
        elimUndo: undo,
      }),
    );
    render(<Elimination />);
    const result = screen.getByTestId("elim-result");
    expect(result.textContent).toContain("3 through");
    expect(result.textContent).toContain("1,284 → 80 → 40 → 27 → 3");
    expect(result.textContent).toContain("Ctrl+Z takes it back");
    expect(within(screen.getByTestId("elim-winners")).getAllByRole("button")).toHaveLength(3);
    await userEvent.click(within(screen.getByTestId("elim-winners")).getAllByRole("button")[1]!);
    expect(usePicks.getState().cursor).toBe(5);
    expect(usePicks.getState().mode).toBe("loupe");
    await userEvent.click(screen.getByRole("button", { name: /Back to the loupe/ }));
    expect(stop).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /Reopen the final/ }));
    expect(undo).toHaveBeenCalled();
  });
});

// ---- the peek ----

describe("the peek", () => {
  let restore = () => undefined as void;
  beforeEach(() => {
    restore = sized();
  });
  afterEach(() => restore());

  it("placement is the half opposite the card", () => {
    expect(peekPlacement(900, 400, 100)).toEqual({ left: 458, top: 8, width: 434, height: 384 });
    expect(peekPlacement(900, 400, 700)).toEqual({ left: 8, top: 8, width: 434, height: 384 });
    expect(peekFits(peekPlacement(900, 400, 100))).toBe(true);
    expect(peekFits(peekPlacement(360, 400, 100))).toBe(false);
  });

  it("maps the pointer through object-fit: contain", () => {
    // A 3:2 picture in a square box has bars above and below.
    expect(containRect(100, 100, 1.5)).toEqual({ x: 0, y: expect.closeTo(16.67, 1), width: 100, height: expect.closeTo(66.67, 1) });
    expect(pictureAt(50, 50, 100, 100, 1.5)).toEqual({ fx: 0.5, fy: expect.closeTo(0.5, 5) });
    expect(pictureAt(0, 0, 100, 100, 1.5)).toEqual({ fx: 0, fy: 0 });
    expect(pictureAt(100, 100, 100, 100, 1.5)).toEqual({ fx: 1, fy: 1 });
    expect(zoomText(3)).toBe("3×");
    expect(zoomText(3.75)).toBe("3.8×");
  });

  it("hover shows it on the opposite half; the wheel zooms; Z hides it", () => {
    showHeat({ n: 12 });
    render(<Elimination />);
    expect(screen.queryByTestId("peek")).toBeNull();
    const card = screen.getAllByTestId("elim-card")[0]!;
    fireEvent.mouseMove(card, { clientX: 60, clientY: 40 });
    const peek = screen.getByTestId("peek");
    expect(peek.getAttribute("data-side")).toBe("right");
    expect(peek.getAttribute("data-zoom")).toBe("3");
    expect(peek.textContent).toContain("3×");
    expect(peek.textContent).toContain("In");
    fireEvent.wheel(card, { deltaY: -100 });
    expect(usePicks.getState().peekZoom).toBeCloseTo(3.75, 5);
    expect(screen.getByTestId("peek").getAttribute("data-zoom")).toBe("3.75");
    fireEvent.wheel(card, { deltaY: 100 });
    fireEvent.wheel(card, { deltaY: 100 });
    expect(usePicks.getState().peekZoom).toBeCloseTo(2.4, 5);
    fireEvent.keyDown(window, { key: "Shift", shiftKey: true });
    expect(screen.getByTestId("peek").getAttribute("data-zoom")).toBe("1");
    fireEvent.keyUp(window, { key: "Shift", shiftKey: false });
    act(() => usePicks.getState().togglePeek());
    expect(screen.queryByTestId("peek")).toBeNull();
    act(() => usePicks.getState().togglePeek());
    expect(screen.getByTestId("peek")).toBeTruthy();
    fireEvent.mouseLeave(card);
    expect(screen.queryByTestId("peek")).toBeNull();
  });

  it("the peek sits on the left when the card is on the right", () => {
    restore();
    restore = sized();
    const orig = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.hasAttribute("data-elim-img")) return { left: 800, top: 10, width: 100, height: 70, right: 900, bottom: 80, x: 800, y: 10, toJSON: () => ({}) };
      return orig.call(this);
    };
    showHeat({ n: 12 });
    render(<Elimination />);
    fireEvent.mouseMove(screen.getAllByTestId("elim-card")[0]!, { clientX: 850, clientY: 40 });
    expect(screen.getByTestId("peek").getAttribute("data-side")).toBe("left");
    Element.prototype.getBoundingClientRect = orig;
  });

  it("a narrow stage swaps the peek for a 2x lens in the card", () => {
    restore();
    restore = sized(360, 420);
    showHeat({ n: 12 });
    render(<Elimination />);
    const card = screen.getAllByTestId("elim-card")[0]!;
    fireEvent.mouseMove(card, { clientX: 60, clientY: 40 });
    expect(screen.queryByTestId("peek")).toBeNull();
    // The picture loads asynchronously; the lens is its transform.
    const img = card.querySelector("img");
    if (img) expect(img.style.transform).toBe("scale(2)");
  });

  it("peek off shows nothing on hover", () => {
    act(() => usePicks.setState({ peek: false }));
    showHeat({ n: 12 });
    render(<Elimination />);
    fireEvent.mouseMove(screen.getAllByTestId("elim-card")[0]!, { clientX: 60, clientY: 40 });
    expect(screen.queryByTestId("peek")).toBeNull();
    act(() => usePicks.setState({ peek: true }));
  });
});

// ---- the Bar ----

describe("the Bar", () => {
  it("Eliminate opens the mode and stops it again", async () => {
    act(() => usePicks.getState().openDoc("p1", makeDoc()));
    const start = vi.fn();
    const stop = vi.fn();
    act(() => usePicks.setState({ startElimMode: start, stopElim: stop }));
    render(<Bottom />);
    const btn = screen.getByRole("button", { name: /Eliminate/ });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(btn);
    expect(start).toHaveBeenCalled();
    act(() => usePicks.setState({ mode: "elim" }));
    expect(screen.getByRole("button", { name: /Eliminate/ }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(screen.getByRole("button", { name: /Eliminate/ }));
    expect(stop).toHaveBeenCalled();
  });

  it("in the mode the filmstrip is hidden and Pick and Reject act on the card the keys act on", async () => {
    act(() => usePicks.getState().openDoc("p1", makeDoc()));
    const togglePick = vi.fn();
    const toggleReject = vi.fn();
    act(() => usePicks.setState({ togglePick, toggleReject, actTarget: () => -1 }));
    const { rerender } = render(<Bottom />);
    expect(screen.getByTestId("filmstrip")).toBeTruthy();
    act(() => usePicks.setState({ mode: "elim" }));
    rerender(<Bottom />);
    expect(screen.queryByTestId("filmstrip")).toBeNull();
    // No card to act on (a break, the start screen): disabled.
    expect(screen.getByRole("button", { name: /^Pick/ }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: /^Reject/ }).getAttribute("aria-disabled")).toBe("true");
    // A card under the pointer or focused: enabled, toggling, with no advance.
    act(() => usePicks.setState({ actTarget: () => 4 }));
    rerender(<Bottom />);
    const pick = screen.getByRole("button", { name: /^Pick/ });
    expect(pick.getAttribute("aria-disabled")).toBeNull();
    await userEvent.click(pick);
    expect(togglePick).toHaveBeenCalledWith([4]);
    await userEvent.click(screen.getByRole("button", { name: /^Reject/ }));
    expect(toggleReject).toHaveBeenCalledWith([4]);
  });
});

// ---- free ranking in a heat ----

/** Lays the heat's cards out 4 to a row, 100 px apart, so a drag can find the nearest card. */
function layCards() {
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = (left: number, top: number, w: number, h: number) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top, toJSON: () => ({}) });
    if (this.getAttribute("data-testid") === "elim-grid") return box(0, 0, 400, 200);
    if (this.hasAttribute("data-elim-card")) {
      const idx = Number(this.getAttribute("data-idx"));
      return box((idx % 4) * 100, Math.floor(idx / 4) * 100, 90, 90);
    }
    return rect.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
  };
}

function mouse(type: "pointerdown" | "pointermove" | "pointerup", x: number, y: number, target: EventTarget = window) {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
  });
}

describe("free ranking in a heat", () => {
  it("draws the cards in your order (elimShown), not the heat's", () => {
    showHeat({ n: 6 });
    act(() => usePicks.setState({ elimShown: [5, 3, 1, 0, 2, 4] }));
    render(<Elimination />);
    const order = screen.getAllByTestId("elim-card").map((c) => c.getAttribute("data-idx"));
    expect(order).toEqual(["0", "1", "2", "3", "4", "5"]);
    // The first card in the grid is picture 5.
    const first = screen.getAllByTestId("elim-card")[0]!;
    expect(first.closest("[data-item]")?.getAttribute("data-item")).toBe("5");
    expect(screen.getAllByTestId("elim-card").map((c) => c.closest("[data-item]")?.getAttribute("data-item"))).toEqual(["5", "3", "1", "0", "2", "4"]);
  });

  it("ignores an elimShown that is not this heat's cards", () => {
    showHeat({ n: 4 });
    act(() => usePicks.setState({ elimShown: [9, 8] }));
    render(<Elimination />);
    expect(screen.getAllByTestId("elim-card").map((c) => c.closest("[data-item]")?.getAttribute("data-item"))).toEqual(["0", "1", "2", "3"]);
  });

  it("a card's tools mark it without toggling keep or cut", async () => {
    showHeat({ n: 6, kept: [0, 1, 2] });
    const toggle = vi.fn();
    const togglePick = vi.fn();
    const toggleLabelOn = vi.fn();
    act(() => usePicks.setState({ elimToggle: toggle, togglePick, toggleLabelOn }));
    render(<Elimination />);
    const wrap = screen.getAllByTestId("elim-card")[3]!.closest("[data-item]") as HTMLElement;
    await userEvent.click(within(wrap).getByRole("button", { name: "Mark as pick" }));
    await userEvent.click(within(wrap).getByRole("button", { name: "Mark as favorite" }));
    expect(togglePick).toHaveBeenCalledWith([3]);
    expect(toggleLabelOn).toHaveBeenCalledWith([3], "fav");
    expect(toggle).not.toHaveBeenCalled();
    // The card itself still toggles.
    await userEvent.click(screen.getAllByTestId("elim-card")[3]!);
    expect(toggle).toHaveBeenCalledWith(3);
  });

  it("tells the store which card the pointer is on", () => {
    showHeat({ n: 6 });
    render(<Elimination />);
    const wrap = screen.getAllByTestId("elim-card")[2]!.closest("[data-item]") as HTMLElement;
    fireEvent.pointerEnter(wrap);
    expect(usePicks.getState().hover).toBe(2);
    fireEvent.pointerLeave(wrap);
    expect(usePicks.getState().hover).toBe(-1);
  });

  it("dragging a card moves it in your order; a plain click still toggles", () => {
    const restore = layCards();
    try {
      showHeat({ n: 8 });
      const moveItems = vi.fn();
      const toggle = vi.fn();
      act(() => usePicks.setState({ moveItems, elimToggle: toggle }));
      render(<Elimination />);
      const card = (k: number) => screen.getAllByTestId("elim-card")[k]!;
      // A click: no movement, so it toggles.
      mouse("pointerdown", 40, 40, card(0));
      mouse("pointerup", 40, 40);
      fireEvent.click(card(0));
      expect(toggle).toHaveBeenCalledWith(0);
      expect(moveItems).not.toHaveBeenCalled();
      // Drag card 0 onto the right half of card 2: it goes before card 3.
      mouse("pointerdown", 40, 40, card(0));
      mouse("pointermove", 270, 40);
      expect(screen.getByTestId("move-ghost")).toBeTruthy();
      expect(screen.getByTestId("move-caret")).toBeTruthy();
      mouse("pointerup", 270, 40);
      expect(moveItems).toHaveBeenCalledWith([0], 3);
      // The click after a drag doesn't toggle.
      fireEvent.click(card(0));
      expect(toggle).toHaveBeenCalledTimes(1);
    } finally {
      restore();
    }
  });

  it("Esc cancels a drag, and the peek hides while dragging", () => {
    const restoreSized = sized(936, 420);
    const restore = layCards();
    try {
      showHeat({ n: 8 });
      const moveItems = vi.fn();
      act(() => usePicks.setState({ moveItems, peek: true }));
      render(<Elimination />);
      const card = screen.getAllByTestId("elim-card")[0]!;
      fireEvent.mouseMove(card, { clientX: 60, clientY: 40 });
      expect(screen.getByTestId("peek")).toBeTruthy();
      mouse("pointerdown", 40, 40, card);
      mouse("pointermove", 270, 40);
      expect(screen.getByTestId("move-ghost")).toBeTruthy();
      expect(screen.queryByTestId("peek")).toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByTestId("move-ghost")).toBeNull();
      mouse("pointerup", 270, 40);
      expect(moveItems).not.toHaveBeenCalled();
    } finally {
      restore();
      restoreSized();
    }
  });

  it("the instruction line and the menu say Shift+F for the final", async () => {
    showHeat({ n: 6 });
    render(<Elimination />);
    expect(screen.getByTestId("elim-help").textContent).toContain("Drag a card into your order");
    await userEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(screen.getByRole("menuitem", { name: /Go to the final \(Shift\+F\)/ })).toBeTruthy();
  });
});

// ---- layout ----

describe("layout", () => {
  it("24 cards fit a 960x600 stage and tell the store the column count", () => {
    const restore = sized(936, 420);
    try {
      showHeat({ n: 24, heat: heatOf(Array.from({ length: 24 }, (_, i) => i), { quota: 12 }) });
      render(<Elimination />);
      const grid = screen.getByTestId("elim-grid");
      const f = fitCards(936, 420, 24);
      expect(screen.getAllByRole("checkbox")).toHaveLength(24);
      expect(Number(grid.getAttribute("data-card-w"))).toBe(f.width);
      expect(Number(grid.getAttribute("data-cols"))).toBe(f.cols);
      expect(usePicks.getState().elimCols).toBe(f.cols);
      const rows = Math.ceil(24 / f.cols);
      expect(rows * f.height + (rows - 1) * 8).toBeLessThanOrEqual(420);
      expect(f.width).toBeGreaterThanOrEqual(40);
    } finally {
      restore();
    }
  });
});
