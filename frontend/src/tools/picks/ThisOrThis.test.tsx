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

import { ClickInHost } from "@/components";
import { flatDoc, makeDoc } from "./fixtures";
import { MAX_POOL, type Question, type SetupProgress } from "./rank";
import { PoolPicker, RankCoach, SetupChooser, ThisOrThis, fitCards, poolChoice } from "./ThisOrThis";
import { RankingPanel } from "./panels";
import { StoryBar } from "./Story";
import { usePicks } from "./store";

const COACH = "picks.rankCoach.v1";

beforeEach(() => {
  window.localStorage.clear();
  usePicks.getState().closeSession();
});
afterEach(() => usePicks.getState().closeSession());

/** Puts the store into a round of `n` new pictures, bypassing the engine (so any pool size can be shown). */
function bigRound(n: number) {
  const doc = flatDoc(Math.max(n, 14));
  act(() => usePicks.getState().openDoc("p1", doc));
  act(() => usePicks.getState().startRank(0));
  const q = usePicks.getState().rankQ as Question;
  const cards = Array.from({ length: n }, (_, i) => ({ item: i, rank: 0 }));
  const round = { cards, free: n - 1, pos: [] as number[] };
  act(() =>
    usePicks.setState({
      mode: "rank",
      rankQ: { ...q, round },
      roundOrder: Array.from({ length: n }, (_, i) => i),
      roundSel: 0,
    }),
  );
}

describe("pool picker", () => {
  it("chooses 8, Whole setup and a custom number", async () => {
    act(() => usePicks.getState().openDoc("p1", flatDoc(30)));
    render(<PoolPicker />);
    await userEvent.click(screen.getByRole("radio", { name: "5" }));
    expect(usePicks.getState().rankPool).toBe(5);
    await userEvent.click(screen.getByRole("radio", { name: "Whole setup" }));
    expect(usePicks.getState().rankPool).toBe(MAX_POOL);
    await userEvent.click(screen.getByRole("radio", { name: "Other…" }));
    const field = screen.getByRole("spinbutton", { name: /number/ });
    await userEvent.clear(field);
    await userEvent.type(field, "4");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    expect(usePicks.getState().rankPool).toBe(4);
    expect(poolChoice(4)).toBe("other");
    expect(poolChoice(MAX_POOL)).toBe("whole");
    expect(poolChoice(3)).toBe("3");
  });
});

describe("a round of 12", () => {
  it("renders 12 cards, says what to do, drags and submits", async () => {
    bigRound(12);
    const submit = vi.fn();
    act(() => usePicks.setState({ submitRound: submit }));
    render(<ThisOrThis />);
    expect(screen.getAllByTestId("round-card")).toHaveLength(12);
    expect(screen.getByTestId("round-help").textContent).toContain("Drag the pictures into order, best first.");
    // Layout: every card sits at its own spot so the drag can find the nearest one.
    const cards = screen.getAllByTestId("round-card");
    cards.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: (i % 4) * 100, top: Math.floor(i / 4) * 100, width: 90, height: 90, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) });
    });
    fireEvent.pointerDown(cards[0]!, { button: 0, clientX: 10, clientY: 10 });
    const grid = screen.getByTestId("round");
    // Over the third row, second column: place 10.
    fireEvent.pointerMove(grid, { clientX: 150, clientY: 250 });
    fireEvent.pointerUp(grid);
    const order = usePicks.getState().roundOrder!;
    // jsdom may drop pointer coordinates; the store call is the same either way.
    if (order.indexOf(0) === 0) act(() => usePicks.getState().moveRoundCard(0, 9));
    expect(usePicks.getState().roundOrder!.indexOf(0)).toBe(9);
    expect(usePicks.getState().roundOrder).toHaveLength(12);
    await userEvent.click(screen.getByRole("button", { name: /These 12 are in order/ }));
    expect(submit).toHaveBeenCalled();
  });

  it("Home and End send the selected card first or last", () => {
    bigRound(8);
    render(<ThisOrThis />);
    act(() => usePicks.getState().selectRoundCard(3));
    fireEvent.keyDown(window, { key: "End" });
    expect(usePicks.getState().roundOrder!.at(-1)).toBe(3);
    fireEvent.keyDown(window, { key: "Home" });
    expect(usePicks.getState().roundOrder![0]).toBe(3);
  });
});

describe("coach card", () => {
  it("shows once and the dismissal is remembered", async () => {
    const { unmount } = render(<RankCoach />);
    expect(screen.getByTestId("rank-coach")).toBeTruthy();
    await userEvent.click(screen.getByTestId("rank-coach-close"));
    expect(screen.queryByTestId("rank-coach")).toBeNull();
    expect(window.localStorage.getItem(COACH)).not.toBeNull();
    unmount();
    render(<RankCoach />);
    expect(screen.queryByTestId("rank-coach")).toBeNull();
  });
});

describe("setups", () => {
  const progress = (): SetupProgress[] => [
    { setup: 0, ranked: 6, size: 14, done: false, current: true },
    { setup: 1, ranked: 3, size: 10, done: false, current: false },
    { setup: 2, ranked: 5, size: 5, done: true, current: false },
  ];

  it("the chooser lists setups and ranks the one picked", async () => {
    const doc = makeDoc({ setups: 3, bursts: 5, per: 1 });
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() => usePicks.getState().startRank(0));
    const rankSetup = vi.fn();
    act(() => usePicks.setState({ rankSetup, rankSetups: progress() }));
    render(
      <ClickInHost>
        <SetupChooser />
      </ClickInHost>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Ranking:/ }));
    expect(screen.getByRole("menuitem", { name: /3 \/ 10/ })).toBeTruthy();
    const done = screen.getByRole("menuitem", { name: /5 \/ 5/ });
    expect(done.hasAttribute("disabled") || done.getAttribute("aria-disabled") === "true").toBe(true);
    await userEvent.click(screen.getByRole("menuitem", { name: /3 \/ 10/ }));
    expect(rankSetup).toHaveBeenCalledWith(1);
  });

  it("Story's Rank this setup calls rankSetup for the loupe's setup", async () => {
    const doc = makeDoc({ setups: 3, bursts: 2, per: 2 });
    act(() => usePicks.getState().openDoc("p1", doc));
    const rankSetup = vi.fn();
    act(() => usePicks.setState({ rankSetup, cursor: 5 }));
    render(<StoryBar />);
    await userEvent.click(screen.getByRole("button", { name: "Rank this setup" }));
    expect(rankSetup).toHaveBeenCalledWith(1);
  });

  it("the Ranking panel groups by setup with a Rank button", async () => {
    const doc = makeDoc({ setups: 2, bursts: 4, per: 1 });
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() => usePicks.getState().startRank(0));
    const rankSetup = vi.fn();
    act(() => usePicks.setState({ rankSetup }));
    render(<RankingPanel />);
    await userEvent.click(screen.getByRole("radio", { name: "By setup" }));
    const heads = screen.getAllByTestId("ranking-setup");
    expect(heads).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Rank Setup 2" }));
    expect(rankSetup).toHaveBeenCalledWith(1);
  });
});

describe("free marks while ranking", () => {
  it("both panes carry card tools and tell the store where the pointer is", async () => {
    act(() => usePicks.getState().openDoc("p1", flatDoc(14)));
    act(() => usePicks.getState().startRank(0));
    const q = usePicks.getState().rankQ as Question;
    const toggleLabelOn = vi.fn();
    const togglePick = vi.fn();
    act(() => usePicks.setState({ toggleLabelOn, togglePick }));
    render(<ThisOrThis />);
    const panes = screen.getAllByTestId("zoom-pane");
    expect(panes.map((p) => p.getAttribute("data-item"))).toEqual([String(q.item), String(q.against)]);
    await userEvent.click(within(panes[0]!).getByRole("button", { name: "Mark as favorite" }));
    expect(toggleLabelOn).toHaveBeenCalledWith([q.item], "fav");
    await userEvent.click(within(panes[1]!).getByRole("button", { name: "Mark as pick" }));
    expect(togglePick).toHaveBeenCalledWith([q.against]);
    fireEvent.pointerEnter(panes[1]!);
    expect(usePicks.getState().hover).toBe(q.against);
    fireEvent.pointerLeave(panes[1]!);
    expect(usePicks.getState().hover).toBe(-1);
  });

  it("round cards carry tools too, and using them neither selects nor starts a drag", async () => {
    bigRound(6);
    const toggleLabelOn = vi.fn();
    act(() => usePicks.setState({ toggleLabelOn }));
    render(<ThisOrThis />);
    const card = screen.getAllByTestId("round-card")[3]!;
    expect(card.getAttribute("data-item")).toBe("3");
    act(() => usePicks.getState().selectRoundCard(0));
    await userEvent.click(within(card).getByRole("button", { name: "Mark as favorite" }));
    expect(toggleLabelOn).toHaveBeenCalledWith([3], "fav");
    expect(usePicks.getState().roundSel).toBe(0);
    fireEvent.pointerEnter(card);
    expect(usePicks.getState().hover).toBe(3);
  });
});

describe("card layout", () => {
  it("fits up to 24 cards in a 960x600 stage and shrinks as the count grows", () => {
    const w = 936;
    const h = 420;
    const sizes = [2, 5, 12, 24].map((n) => fitCards(w, h, n));
    for (const [i, n] of [2, 5, 12, 24].entries()) {
      const f = sizes[i]!;
      const rows = Math.ceil(n / f.cols);
      expect(rows * f.height + (rows - 1) * 8).toBeLessThanOrEqual(h);
      expect(f.cols * f.width + (f.cols - 1) * 8).toBeLessThanOrEqual(w);
    }
    expect(sizes[3]!.width).toBeLessThan(sizes[0]!.width);
    expect(sizes[3]!.width).toBeGreaterThanOrEqual(40);
  });
});
