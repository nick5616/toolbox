import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  ImageThumb: vi.fn(),
  WarmThumbs: vi.fn(),
  FillSizes: vi.fn(),
  FinishRounds: vi.fn(),
  Save: vi.fn(),
}));
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FilesService: { ImageThumb: api.ImageThumb },
    PicksService: { WarmThumbs: api.WarmThumbs, FillSizes: api.FillSizes, FinishRounds: api.FinishRounds, Save: api.Save, Sessions: vi.fn(), DefaultExport: vi.fn() },
  };
});
vi.mock("@/components/toast", () => toasts);
vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: 1180, height: 700 }) }));

import { ClickInHost } from "@/components";
import { clearThumbs } from "@/lib/thumbs";
import { useUI } from "@/state/ui";
import { makeDoc } from "../fixtures";
import { PICKED } from "../logic";
import { replayRounds } from "../rounds";
import { usePicks } from "../store";
import { RoundsScreen } from "./RoundsScreen";

const st = () => usePicks.getState();

/** 3 setups of 4 photos (items 0–3, 4–7, 8–11). */
function open(opts: Parameters<typeof makeDoc>[0] = { setups: 3, bursts: 2, per: 2 }) {
  st().openDoc("p1", makeDoc(opts));
  st().startRounds();
  // These tests mark all 12 photos; lift Round 1's cap (two thirds of the photos by default) out of the way.
  const d = st().doc;
  if (d?.funnel) st().edit({ ...d, funnel: { ...d.funnel, cap1: 400 } });
}

function mount() {
  return render(
    <ClickInHost>
      <RoundsScreen />
    </ClickInHost>,
  );
}

const like = (...items: number[]) => items.forEach((i) => st().roundsVote(1, i, 1));
/** Marks photos good enough in Round 2 (they must be liked). */
const good = (...items: number[]) => items.forEach((i) => st().roundsVote(2, i, 1));

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset());
  api.ImageThumb.mockResolvedValue("data:image/jpeg;base64,AAAA");
  api.WarmThumbs.mockResolvedValue(undefined);
  api.Save.mockResolvedValue({});
  toasts.toast.mockReset();
  clearThumbs();
  localStorage.clear();
  st().closeSession();
  useUI.getState().leaseStudio(null);
});

describe("RoundsScreen", () => {
  it("turns Studio mode on while it is open and restores it after", () => {
    open();
    const { unmount } = mount();
    expect(useUI.getState().studioLease).toBe("picks");
    unmount();
    expect(useUI.getState().studioLease).toBe(null);
  });

  it("shows every photo in round 1 and likes with a click", () => {
    open();
    mount();
    expect(screen.getAllByRole("group")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Like DSC00002" }));
    expect(screen.getByRole("group", { name: "DSC00002, liked" })).toBeTruthy();
    expect(screen.getByTestId("strip-liked").textContent).toContain("1 / 400");
  });

  it("the like counter warns at 90 % of the cap and turns red at the cap", () => {
    open();
    like(0, 1, 2, 3, 4, 5, 6, 7, 8);
    st().setRoundsCap1(10);
    mount();
    expect(screen.getByTestId("strip-liked").getAttribute("data-level")).toBe("warn");
    act(() => {
      st().roundsVote(1, 9, 1);
    });
    expect(screen.getByTestId("strip-liked").getAttribute("data-level")).toBe("danger");
  });

  it("refuses a like at the cap with a toast", () => {
    open();
    like(0, 1);
    st().setRoundsCap1(2);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Like DSC00005" }));
    expect(toasts.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "2 liked: that's the cap. Unlike one to like this." }));
    expect(screen.getByRole("group", { name: "DSC00005, not decided" })).toBeTruthy();
  });

  it("asks before leaving round 1 with unseen photos", () => {
    open();
    like(0);
    mount();
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByText(/You've looked at 0 of 12/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to round 2" }));
    expect(st().doc!.funnel!.round).toBe(2);
  });

  it("won't go on without a like", () => {
    open();
    mount();
    expect(screen.getByTestId("strip-main").getAttribute("aria-disabled")).toBe("true");
  });

  it("round 2 skips sets without likes and steps through the others", () => {
    open();
    like(0, 1, 8);
    st().setRound(2);
    mount();
    expect(screen.getByRole("button", { name: /Set 1 of 2/ })).toBeTruthy();
    expect(screen.getAllByRole("group")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByRole("button", { name: /Set 2 of 2/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00008, not decided" })).toBeTruthy();
    expect(st().doc!.funnel!.visited2).toEqual(expect.arrayContaining([0, 2]));
    // the set on screen is saved, so quitting comes back to it
    expect(st().doc!.funnel!.set2).toBe(2);
    // the last set's main button goes on to Flaws
    expect(screen.getByTestId("strip-main").textContent).toBe("Next round →");
  });

  it("round 2 is positive: unmarked photos don't go on, good and not are distinct", () => {
    open();
    like(0, 1);
    st().setRound(2);
    mount();
    expect(screen.getAllByRole("group", { name: /, not decided$/ })).toHaveLength(2);
    expect(screen.getByTestId("strip-liked").textContent).toContain("2 here");
    fireEvent.click(screen.getByRole("button", { name: "Good DSC00000" }));
    expect(screen.getByRole("group", { name: "DSC00000, good" })).toBeTruthy();
    expect(st().doc!.funnel!.events.at(-1)).toMatchObject({ r: 2, i: 0, v: 1 });
    expect(replayRounds(st().doc!).good2).toEqual(expect.arrayContaining([true]));
    expect(replayRounds(st().doc!).count2).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Not DSC00001" }));
    expect(screen.getByRole("group", { name: "DSC00001, not" }).getAttribute("data-dimmed")).toBe("");
    expect(st().doc!.funnel!.events.at(-1)).toMatchObject({ r: 2, i: 1, v: -1 });
    expect(replayRounds(st().doc!).count2).toBe(1);
    // Clicking the half that is on clears it.
    fireEvent.click(screen.getByRole("button", { name: "Not DSC00001" }));
    expect(screen.getByRole("group", { name: "DSC00001, not decided" })).toBeTruthy();
    expect(screen.getByTestId("strip-liked").textContent).toContain("2 here");
    expect(screen.getByText("1 good enough")).toBeTruthy();
    expect(screen.getByText("1 good enough in all")).toBeTruthy();
  });

  it("cutting in round 3 is a vote on round 3, and the set's good-enough photos are all it shows", () => {
    open();
    like(0, 1, 2);
    good(0, 1);
    st().setRound(3);
    mount();
    expect(screen.getAllByRole("group")).toHaveLength(2); // 2 was liked but never marked
    expect(screen.getByRole("group", { name: "DSC00000, kept" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cut DSC00001" }));
    expect(screen.getByRole("group", { name: "DSC00001, cut" })).toBeTruthy();
    expect(st().doc!.funnel!.events.at(-1)).toMatchObject({ r: 3, i: 1, v: -1 });
    expect(screen.getByText("1 cut")).toBeTruthy();
    expect(screen.getByText("1 going to the final")).toBeTruthy();
  });

  it("round 3 skips sets without good-enough photos", () => {
    open();
    like(0, 4, 8);
    good(0, 8);
    st().setRound(3);
    mount();
    expect(screen.getByRole("button", { name: /Set 1 of 2/ })).toBeTruthy();
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByRole("button", { name: /Set 2 of 2/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00008, kept" })).toBeTruthy();
    expect(st().doc!.funnel!.set3).toBe(2);
    expect(st().doc!.funnel!.visited3).toEqual(expect.arrayContaining([0, 2]));
    expect(st().doc!.funnel!.set2 ?? null).toBeNull();
    expect(screen.getByTestId("strip-main").textContent).toBe("Next round →");
  });

  it("opens on the set that was saved", () => {
    open();
    like(0, 4, 8);
    good(0, 4, 8);
    st().setRound(2);
    st().setRoundsSet(2);
    st().setRound(3);
    st().setRoundsSet(1);
    const { unmount } = mount();
    expect(screen.getByRole("button", { name: /Set 2 of 3/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00004, kept" })).toBeTruthy();
    unmount();
    act(() => st().setRound(2));
    mount();
    expect(screen.getByRole("button", { name: /Set 3 of 3/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "DSC00008, good" })).toBeTruthy();
  });

  it("Enter goes to the next set and Shift+Enter back", () => {
    open();
    like(0, 8);
    st().setRound(2);
    mount();
    act(() => void st().handleKey("Enter"));
    expect(screen.getByRole("button", { name: /Set 2 of 2/ })).toBeTruthy();
    act(() => void st().handleKey("Enter", { shift: true }));
    expect(screen.getByRole("button", { name: /Set 1 of 2/ })).toBeTruthy();
  });

  it("the set list jumps and dims sets without likes (with the round's counts)", () => {
    open();
    like(0, 8);
    st().setRound(2);
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Set 1 of 2/ }));
    const list = screen.getByRole("listbox", { name: "Sets" });
    expect(within(list).getAllByRole("option")).toHaveLength(3);
    fireEvent.click(within(list).getByText("Setup 3"));
    expect(screen.getByRole("button", { name: /Set 2 of 2/ })).toBeTruthy();
  });

  it("leaving round 2 asks about photos with no answer, and says they don't go on", () => {
    open();
    like(0, 1, 2, 4, 5, 8);
    good(0, 1, 2, 4, 5);
    st().setRound(2);
    mount();
    fireEvent.click(screen.getByTestId("strip-main")); // set 2
    fireEvent.click(screen.getByTestId("strip-main")); // set 3: the last, so now "Next round"
    expect(screen.getByTestId("strip-main").textContent).toBe("Next round →");
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByText("1 photo in 1 set has no answer yet. They don't go on. Go to Flaws?")).toBeTruthy();
    expect(st().doc!.funnel!.round).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Go to Flaws" }));
    expect(st().doc!.funnel!.round).toBe(3);
  });

  it("the next round's tab leaves early, through the same question", () => {
    open();
    like(0, 1, 2, 4, 5, 8);
    good(0);
    st().setRound(2);
    mount();
    // On set 1 of 3, the main button is "Next set", but the Flaws tab works already.
    expect(screen.getByTestId("strip-main").textContent).toBe("Next set →");
    const tab = screen.getByRole("tab", { name: "3 Flaws" });
    expect(tab.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("tab", { name: "4 Final" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(tab);
    expect(screen.getByText("5 photos in 3 sets have no answer yet. They don't go on. Go to Flaws?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to Flaws" }));
    expect(st().doc!.funnel!.round).toBe(3);
  });

  it("leaving round 2 doesn't ask when every photo has an answer", () => {
    open();
    like(0, 1);
    good(0);
    st().roundsVote(2, 1, -1);
    st().setRound(2);
    mount();
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(st().doc!.funnel!.round).toBe(3);
  });

  it("leaving round 3 asks about sets you haven't looked at", () => {
    open();
    like(0, 4, 8, 9);
    good(0, 4, 8, 9);
    st().setRound(3);
    mount();
    // set 1 is on screen (visited); sets 2 and 3 are not: 1 + 2 photos go on untouched
    act(() => st().setRoundsSet(2)); // to the last set
    act(() => st().edit({ ...st().doc!, funnel: { ...st().doc!.funnel!, visited3: [2] } }));
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByText("2 sets you haven't looked at go on with all their photos (2 photos). Go to the final?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to the final" }));
    expect(st().doc!.funnel!.round).toBe(4);
  });

  it("leaving round 3 doesn't ask once every set was opened", () => {
    open();
    like(0, 4);
    good(0, 4);
    st().setRound(3);
    mount();
    fireEvent.click(screen.getByTestId("strip-main")); // to set 2: both visited now
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(st().doc!.funnel!.round).toBe(4);
  });

  it("falls back to plain chunks while the photos aren't grouped", () => {
    open({ setups: 1, bursts: 3, per: 4, analyzed: 0 });
    like(0, 1);
    st().setRound(2);
    mount();
    expect(screen.getByText("Grouping your photos…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use plain chunks" }));
    expect(screen.getByRole("button", { name: /Set 1 of 1/ })).toBeTruthy();
    expect(screen.getAllByRole("group")).toHaveLength(2);
  });

  it("shows the rest of a set read-only", () => {
    open();
    like(0);
    st().setRound(2);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Show the rest of this set (3)" }));
    const rest = screen.getByTestId("rest-of-set");
    expect(within(rest).getAllByRole("group")).toHaveLength(3);
    expect(within(rest).queryByRole("button", { name: /Like|Cut|Keep|Good|Not/ })).toBeNull();
  });

  it("shows the rest of a Flaws set: the photos that aren't good enough", () => {
    open();
    like(0, 1);
    good(0);
    st().setRound(3);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Show the rest of this set (3)" }));
    expect(within(screen.getByTestId("rest-of-set")).getAllByRole("group")).toHaveLength(3);
  });

  it("round 4 shows survivors and Finish says what it replaces", async () => {
    open();
    like(0, 1, 2, 3);
    good(0, 1, 2);
    st().roundsVote(3, 2, -1);
    st().setRound(4);
    st().roundsVote(4, 0, 1);
    const d = st().doc!;
    st().edit({ ...d, items: d.items.map((it, i) => (i === 5 ? { ...it, state: PICKED } : i === 6 ? { ...it, state: PICKED } : it)) });
    api.FinishRounds.mockResolvedValue({ ...st().doc!, funnel: { ...st().doc!.funnel!, finished: 7, round: 5, reached: 5 } });
    mount();
    expect(screen.getAllByRole("group")).toHaveLength(2); // 0 and 1: 2 was cut, 3 never marked good
    fireEvent.click(screen.getByTestId("strip-main"));
    expect(screen.getByText(/1 pick, not 5. Finish anyway\? Replaces your 2 earlier picks\./)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Finish" }));
    });
    expect(api.FinishRounds).toHaveBeenCalledWith("p1");
    expect(st().doc!.funnel!.round).toBe(5);
  });

  it("A, D and S act while the screen is open", () => {
    open();
    mount();
    fireEvent.pointerEnter(screen.getByRole("group", { name: "DSC00003, not decided" }));
    act(() => void st().handleKey("a"));
    expect(screen.getByRole("group", { name: "DSC00003, liked" })).toBeTruthy();
    act(() => void st().handleKey("d"));
    expect(screen.getByRole("group", { name: "DSC00003, disliked" })).toBeTruthy();
    act(() => void st().handleKey("s"));
    expect(screen.getByRole("group", { name: "DSC00003, not decided" })).toBeTruthy();
  });

  it("the round tabs only open rounds you've reached", () => {
    open();
    mount();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["1 Sweep", "2 Good enough", "3 Flaws", "4 Final", "Report"]);
    expect(screen.getByRole("tab", { name: "2 Good enough" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("tab", { name: "3 Flaws" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("tab", { name: "Report" }).getAttribute("aria-disabled")).toBeNull();
    like(0);
    act(() => st().setRound(2));
    act(() => st().setRound(1));
    expect(screen.getByRole("tab", { name: "2 Good enough" }).getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByRole("tab", { name: "3 Flaws" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "2 Good enough" }));
    expect(st().doc!.funnel!.round).toBe(2);
  });

  it("the X leaves Rounds for the loupe", () => {
    open();
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Leave Rounds/ }));
    expect(st().mode).toBe("loupe");
  });

  describe("mass operations", () => {
    it("Shift+A, D and S act on everything on screen", () => {
      open();
      mount();
      act(() => void st().handleKey("A", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, liked$/ })).toHaveLength(12);
      act(() => void st().handleKey("D", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, disliked$/ })).toHaveLength(12);
      act(() => void st().handleKey("S", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, not decided$/ })).toHaveLength(12);
      // one undo step each
      act(() => void st().roundsUndo());
      expect(screen.getAllByRole("group", { name: /, disliked$/ })).toHaveLength(12);
    });

    it("the More menu has the same three, and the hint offers them", async () => {
      open();
      mount();
      expect(screen.getByTestId("strip-hint").textContent).toContain("Drag across photos to mark many");
      fireEvent.click(screen.getByRole("button", { name: /More/ }));
      expect(await screen.findByRole("menuitem", { name: /Dislike everything on screen \(Shift\+D\)/ })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Clear everything on screen \(Shift\+S\)/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: /Like everything on screen/ }));
      expect(screen.getAllByRole("group", { name: /, liked$/ })).toHaveLength(12);
      // using a mass operation retires the hint for good
      expect(screen.queryByTestId("strip-hint")).toBeNull();
      expect(localStorage.getItem("picks.rounds.hint")).toBe("1");
    });

    it("the hint can be dismissed and stays away", () => {
      open();
      const { unmount } = mount();
      fireEvent.click(screen.getByTestId("strip-hint"));
      expect(screen.queryByTestId("strip-hint")).toBeNull();
      unmount();
      mount();
      expect(screen.queryByTestId("strip-hint")).toBeNull();
    });

    it("round 2 says good enough for all and not for all in this set, and they act on the whole set", async () => {
      open();
      like(0, 1, 2, 3);
      st().setRound(2);
      mount();
      fireEvent.click(screen.getByRole("button", { name: /More/ }));
      expect(await screen.findByRole("menuitem", { name: /Mark all in this set good enough \(Shift\+A\)/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: /Mark all in this set not \(Shift\+D\)/ }));
      expect(screen.getAllByRole("group", { name: /, not$/ })).toHaveLength(4);
      act(() => void st().handleKey("A", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, good$/ })).toHaveLength(4);
      act(() => void st().handleKey("S", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, not decided$/ })).toHaveLength(4);
      // each was one undo step
      act(() => void st().roundsUndo());
      expect(screen.getAllByRole("group", { name: /, good$/ })).toHaveLength(4);
    });

    it("round 3 says keep all and cut all in this set, and they act on the whole set", async () => {
      open();
      like(0, 1, 2, 3);
      good(0, 1, 2, 3);
      st().setRound(3);
      mount();
      fireEvent.click(screen.getByRole("button", { name: /More/ }));
      expect(await screen.findByRole("menuitem", { name: /Keep all in this set \(Shift\+A\)/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitem", { name: /Cut all in this set \(Shift\+D\)/ }));
      expect(screen.getAllByRole("group", { name: /, cut$/ })).toHaveLength(4);
      act(() => void st().handleKey("A", { shift: true }));
      expect(screen.getAllByRole("group", { name: /, kept$/ })).toHaveLength(4);
      act(() => void st().roundsUndo());
      expect(screen.getAllByRole("group", { name: /, cut$/ })).toHaveLength(4);
    });
  });
});
