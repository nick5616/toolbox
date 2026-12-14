import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  Sessions: vi.fn(),
  Load: vi.fn(),
  Save: vi.fn(),
  Create: vi.fn(),
  DefaultExport: vi.fn(),
  Export: vi.fn(),
  ListText: vi.fn(),
  Rename: vi.fn(),
  Delete: vi.fn(),
  ImageThumb: vi.fn(),
  URLFor: vi.fn(),
  PickWith: vi.fn(),
  Stat: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PicksService: { Sessions: api.Sessions, Load: api.Load, Save: api.Save, Create: api.Create, DefaultExport: api.DefaultExport, Export: api.Export, ListText: api.ListText, Rename: api.Rename, Delete: api.Delete },
    FilesService: { ImageThumb: api.ImageThumb, PickWith: api.PickWith, Stat: api.Stat },
    MediaService: { URLFor: api.URLFor },
  };
});

import type { ReactNode } from "react";
import { ClickInHost } from "@/components";
import { AppWindowContext, MutableWindowHandle, setDesktopMounted, setKeyTarget } from "@/desktop/window/context";
import { useDesktop } from "@/desktop/store";
import { useModules, type ModuleView } from "@/state/modules";
import { useUI } from "@/state/ui";
import { flatDoc, makeDoc } from "./fixtures";
import { NONE, PICKED } from "./logic";
import { RankingPanel, SetsPanel, PicksListPanel } from "./panels";
import PicksView from "./PicksView";
import { usePicks } from "./store";

const thumbs = () => document.querySelectorAll("[data-thumb]").length;

function mount() {
  return render(
    <ClickInHost>
      <PicksView moduleId="picks" />
    </ClickInHost>,
  );
}

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset());
  api.Sessions.mockResolvedValue([]);
  api.Save.mockResolvedValue({});
  api.DefaultExport.mockResolvedValue({ projectId: "", list: true, sheet: true, copies: false, report: false, collections: false, folder: "" });
  api.ImageThumb.mockResolvedValue("data:image/jpeg;base64,AAAA");
  api.URLFor.mockImplementation(async (p: string) => `/media/t/${p}`);
  api.Stat.mockImplementation(async (paths: string[]) => paths.map((path) => ({ path, exists: true, isDir: false })));
  usePicks.getState().closeSession();
});
afterEach(() => usePicks.getState().closeSession());

describe("PicksView", () => {
  it("starts with the new-session form and the sessions list", async () => {
    api.Sessions.mockResolvedValue([{ id: "p1", name: "Spring shoot", items: 120, updatedAt: Date.now(), kind: "picks", flags: [], thumb: "", missing: 0 }]);
    mount();
    expect(await screen.findByText("Spring shoot")).toBeTruthy();
    expect(screen.getByTestId("new-session")).toBeTruthy();
    expect(screen.getByText("How many edits does your package include?")).toBeTruthy();
    const start = screen.getByRole("button", { name: "Start" });
    expect(start.getAttribute("aria-disabled")).toBe("true"); // no pictures yet
  });

  it("opens a session and shows the counter, the bar and the grouping line while analysing", async () => {
    const doc = makeDoc({ analyzed: 0, target: 20 });
    api.Load.mockResolvedValue(doc);
    mount();
    act(() => usePicks.getState().openDoc("p1", doc));
    expect(await screen.findByText("Grouping…")).toBeTruthy();
    expect(screen.getByTestId("counter").textContent).toBe("0 / 20 picked");
    expect(screen.getByRole("button", { name: /Suggest a start/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Pick(?!s)/})).toBeTruthy();
  });

  it("window keys drive the store and the counter, and Narrow appears over the target", async () => {
    const doc = makeDoc({ target: 2 });
    mount();
    act(() => usePicks.getState().openDoc("p1", doc));
    fireEvent.keyDown(window, { key: "p" });
    expect(usePicks.getState().cursor).toBe(1); // P moves on to the next picture
    fireEvent.keyDown(window, { key: "p" });
    expect(screen.getByTestId("counter").textContent).toBe("2 / 2 picked");
    expect(screen.queryByRole("button", { name: /Narrow to/ })).toBeNull();
    fireEvent.keyDown(window, { key: "p" });
    expect(screen.getByTestId("counter").textContent).toBe("3 / 2 picked");
    const narrow = screen.getByRole("button", { name: /Narrow to 2/ });
    await userEvent.click(narrow);
    expect(await screen.findByText("Which one?")).toBeTruthy();
    // typing into the note field doesn't trigger shortcuts
    act(() => usePicks.getState().stopNarrow());
    fireEvent.keyDown(window, { key: "n" });
    const field = await screen.findByLabelText("Note");
    const before = usePicks.getState().cursor;
    await userEvent.type(field, "xp");
    expect(usePicks.getState().cursor).toBe(before);
    expect(usePicks.getState().doc?.items[before]?.note).toBe("xp");
    expect(usePicks.getState().doc?.items[before]?.state).toBe(NONE); // X and P went into the note
  });

  it("renders only a bounded number of thumbnails for 1,300 pictures", async () => {
    const doc = makeDoc({ setups: 1, bursts: 325, per: 4, target: 20 });
    expect(doc.items).toHaveLength(1300);
    mount();
    act(() => usePicks.getState().openDoc("p1", doc));
    await screen.findByTestId("loupe");
    const inside = (id: string) => screen.getByTestId(id).querySelectorAll("[data-thumb]").length;
    expect(inside("filmstrip")).toBeLessThanOrEqual(4); // the burst
    // The whole shoot beside the loupe mounts only the rows on screen.
    expect(inside("shoot-panel")).toBeGreaterThan(5);
    expect(inside("shoot-panel")).toBeLessThan(150);
    act(() => usePicks.getState().setMode("grid"));
    await screen.findByTestId("grid");
    expect(inside("grid")).toBeGreaterThan(5);
    expect(inside("grid")).toBeLessThan(100);
  });

  it("tells the story of the shoot and S hides the whole shoot", async () => {
    const doc = makeDoc({ setups: 3, bursts: 2, per: 2, target: 2 });
    mount();
    act(() => usePicks.getState().openDoc("p1", doc));
    expect((await screen.findByTestId("story")).textContent).toContain("Setup 1 of 3 · picture 1 of 4 · nothing picked here yet");
    fireEvent.keyDown(window, { key: "p" });
    expect(screen.getByTestId("story").textContent).toContain("1 picked here");
    expect(screen.getByTestId("story").textContent).toContain("1 of 2 picked from 1 of 3 setups · 1 of 12 decided");
    expect(screen.getByTestId("shoot-panel").textContent).toContain("Your picks · 1 of 2");
    fireEvent.keyDown(window, { key: "s" });
    expect(screen.queryByTestId("shoot-panel")).toBeNull();
    fireEvent.keyDown(window, { key: "s" });
    expect(screen.getByTestId("shoot-panel")).toBeTruthy();
  });

  it("the Sets and Picks panels stay small on a big session", () => {
    const doc = flatDoc(1300);
    act(() => usePicks.getState().openDoc("p1", doc));
    const { unmount } = render(<SetsPanel />);
    expect(screen.getByText("Setup 1 · 1300 pictures · 0 picked")).toBeTruthy();
    expect(thumbs()).toBeLessThanOrEqual(5);
    unmount();
    act(() => usePicks.getState().markAt(3, PICKED));
    render(<PicksListPanel />);
    expect(screen.getByText("1 / 20 picked")).toBeTruthy();
  });

  it("clicking a setup row opens the loupe on its first undecided picture", async () => {
    const doc = makeDoc({ setups: 3, bursts: 2, per: 2 });
    doc.items[6] = { ...doc.items[6]!, state: PICKED };
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() => usePicks.getState().setMode("grid"));
    render(<SetsPanel />);
    await userEvent.click(screen.getByRole("button", { name: /Setup 2/ }));
    expect(usePicks.getState().mode).toBe("loupe");
    expect(usePicks.getState().cursor).toBe(4);
  });
});

describe("export panel", () => {
  it("copies the list through the service and sends with the chosen options", async () => {
    const doc = makeDoc({ target: 2 });
    api.ListText.mockResolvedValue("DSC00000.ARW\n");
    api.Export.mockResolvedValue({ id: "j9", moduleId: "picks", status: "queued", inputs: [], outputs: null, progress: 0, message: "" });
    const { ExportPanel } = await import("./panels");
    act(() => {
      usePicks.getState().openDoc("p1", doc);
      usePicks.getState().markAt(0, PICKED);
    });
    render(<ExportPanel />);
    await userEvent.click(screen.getByRole("switch", { name: /Copy the pictures/ }));
    await userEvent.click(screen.getByRole("button", { name: /Send to the photographer/ }));
    await waitFor(() => expect(api.Export).toHaveBeenCalled());
    expect(api.Export).toHaveBeenCalledWith({ projectId: "p1", list: true, sheet: true, copies: true, report: false, collections: false, folder: "" });
    expect(usePicks.getState().exportJobId).toBe("j9");
  });

  it("ranks by This or this?: the choice, the pair with the ladder, and the Ranking panel", async () => {
    const doc = flatDoc(140, 20);
    mount();
    act(() => usePicks.getState().openDoc("p1", doc));
    act(() => {
      usePicks.getState().handleKey("r");
    });
    const chooser = await screen.findByTestId("rank-chooser");
    expect(chooser.textContent).toContain("Every picture, in exact order");
    expect(chooser.textContent).toContain("The top 100 in exact order");
    fireEvent.click(screen.getByTestId("rank-top-start"));
    expect(await screen.findByTestId("rank")).toBeTruthy();
    expect(screen.getByText("This or this?")).toBeTruthy();
    expect(screen.getByTestId("rank-meta").textContent).toMatch(/^Placing picture 2 of 140/);
    expect(screen.getByTestId("rank-ladder")).toBeTruthy();
    expect(screen.getByTestId("rank-open").textContent).toBe("It goes somewhere from #1 to #2");
    expect(screen.getAllByTestId("zoom-pane")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /← This one/ }));
    expect(screen.getByTestId("rank-meta").textContent).toMatch(/^Placing picture 3 of 140/);
    expect(usePicks.getState().doc?.rank?.inGroup[0]).toEqual([1, 0]);

    render(<RankingPanel />);
    const panel = screen.getAllByTestId("ranking-panel").at(-1)!;
    expect(panel.textContent).toContain("2 of 140 ranked");
    expect(panel.textContent).toContain("top 100 exact");
    expect(screen.getByRole("button", { name: "#1 DSC00001.ARW" })).toBeTruthy();
  });
});

describe("PicksView in a desktop window (Phase 28)", () => {
  function inWindow() {
    const m = { id: "picks", name: "Picks", icon: "images", hidden: false } as ModuleView;
    useModules.setState({ list: [m], byId: { picks: m } });
    useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
    const id = useDesktop.getState().open("picks") as string;
    const handle = new MutableWindowHandle({ id, app: "picks", focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 540 }, root: null });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppWindowContext.Provider value={handle}>
        <ClickInHost>{children}</ClickInHost>
      </AppWindowContext.Provider>
    );
    return { id, handle, wrapper };
  }
  afterEach(() => setDesktopMounted(false));

  it("keys drive the session only while its window is the focused one", async () => {
    const { id, wrapper } = inWindow();
    const doc = makeDoc({ target: 2 });
    render(<PicksView moduleId="picks" />, { wrapper });
    act(() => usePicks.getState().openDoc("p1", doc));
    setDesktopMounted(true);
    setKeyTarget("somewhere-else");
    fireEvent.keyDown(window, { key: "p" });
    expect(usePicks.getState().cursor).toBe(0);
    setKeyTarget(id);
    fireEvent.keyDown(window, { key: "p" });
    expect(usePicks.getState().cursor).toBe(1);
  });

  it("the window shows the session name and a Handoff.project opens that session", async () => {
    const { id, wrapper } = inWindow();
    const doc = makeDoc({ target: 20 });
    api.Load.mockResolvedValue(doc);
    render(<PicksView moduleId="picks" />, { wrapper });
    act(() => useUI.getState().handOff({ moduleId: "picks", inputs: [], project: { id: "p9" } }));
    await waitFor(() => expect(api.Load).toHaveBeenCalledWith("p9"));
    await waitFor(() => expect(useDesktop.getState().windows[id]?.doc?.name).toBe("Test shoot"));
  });
});
