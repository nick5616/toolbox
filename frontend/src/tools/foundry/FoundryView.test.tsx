import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const svc = {
    Status: vi.fn(),
    Settings: vi.fn(),
    Projects: vi.fn(),
    Items: vi.fn(),
    Item: vi.fn(),
    AddItems: vi.fn(),
    ApproveSpec: vi.fn(),
    ApproveCheck: vi.fn(),
    Pause: vi.fn(),
    Resume: vi.fn(),
    PauseFactory: vi.fn(),
    SetPriority: vi.fn(),
    SetQuick: vi.fn(),
    SaveProject: vi.fn(),
    ApprovalHash: vi.fn(),
    ArmProject: vi.fn(),
    DisarmProject: vi.fn(),
    InitGit: vi.fn(),
    ChooseReposFolder: vi.fn(),
    Rescan: vi.fn(),
    Abandon: vi.fn(),
    Deploy: vi.fn(),
    MarkDone: vi.fn(),
    Retry: vi.fn(),
    OpenShell: vi.fn(),
    SaveSettings: vi.fn(),
    SetAPIKey: vi.fn(),
    StartScout: vi.fn(),
    // The chamber's real tabs (F6–F8) load these when they open.
    Changes: vi.fn(),
    Runs: vi.fn(),
    SpecVersions: vi.fn(),
    TermBacklog: vi.fn(),
    Transcript: vi.fn(),
  };
  return { svc, width: { value: 0 }, readText: vi.fn() };
});

vi.mock("@/lib/events", () => ({ on: () => () => undefined }));
vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: h.width.value, height: 600 }) }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: { ...h.svc, ReadRequestFile: h.readText } };
});

import { DepState, FoundryStage as S } from "@/lib/api";
import { mkItem, mkProject, mkSettings, mkStatus } from "@/foundry/fixtures";
import { EMPTY_STATUS, useFoundry } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { useToastStore } from "@/components/toast";
import { useDeps } from "@/state/deps";
import { useUI } from "@/state/ui";
import { AppWindowContext, MutableWindowHandle } from "@/desktop/window/context";
import { useDesktop } from "@/desktop/store";
import { useModules, type ModuleView } from "@/state/modules";
import FoundryView, { resetStudioDefault } from "./FoundryView";
import { billingView } from "./ui/Header";
import { SEND_BACK_EVENT } from "./ui/keys";

type Items = ReturnType<typeof mkItem>[];

const P1 = mkProject("p1", { name: "wizard-wars", deployCmd: ["npm", "run", "deploy"] });
const P2 = mkProject("p2", { name: "tierlistify", armed: false });

function seed(o: { items?: Items; projects?: ReturnType<typeof mkProject>[]; settings?: ReturnType<typeof mkSettings>; status?: ReturnType<typeof mkStatus> } = {}) {
  const items = o.items ?? [];
  const projects = o.projects ?? [P1, P2];
  const settings = o.settings ?? mkSettings();
  const status = o.status ?? mkStatus();
  h.svc.Status.mockResolvedValue(status);
  h.svc.Settings.mockResolvedValue(settings);
  h.svc.Projects.mockResolvedValue(projects);
  h.svc.Items.mockResolvedValue(items);
  h.svc.Item.mockImplementation(async (id: string) => items.find((i) => i.id === id));
}

function Mount() {
  return <FoundryView />;
}

async function open(o: Parameters<typeof seed>[0] = {}) {
  seed(o);
  const view = render(<Mount />);
  await waitFor(() => expect(useFoundry.getState().loaded).toBe(true));
  return view;
}

const ids = () =>
  screen
    .queryAllByRole("option")
    .filter((o) => o.id.startsWith("fd-item-"))
    .map((o) => o.id.replace("fd-item-", ""));

beforeEach(() => {
  Object.values(h.svc).forEach((f) => f.mockReset());
  for (const f of [h.svc.ApproveSpec, h.svc.ApproveCheck, h.svc.Pause, h.svc.Resume, h.svc.PauseFactory, h.svc.SetPriority, h.svc.Deploy, h.svc.Abandon, h.svc.Retry, h.svc.MarkDone, h.svc.SetQuick, h.svc.Rescan, h.svc.StartScout]) f.mockResolvedValue(undefined);
  h.svc.Changes.mockResolvedValue({ commits: [], files: [], branch: "", repo: "" });
  h.svc.Runs.mockResolvedValue([]);
  h.svc.SpecVersions.mockResolvedValue([]);
  h.svc.TermBacklog.mockResolvedValue({ runId: "", from: 0, data: "", live: false });
  h.svc.Transcript.mockResolvedValue({ lines: [], next: 0 });
  h.width.value = 0;
  h.readText.mockReset();
  useFoundry.setState({ loaded: false, error: "", status: EMPTY_STATUS, settings: null, projects: {}, projectOrder: [], items: {}, lastRun: {}, screen: "forge", selected: "", tab: "spec", projectFilter: "", stageFilter: "", search: "" });
  useFoundryView.setState({ familyFilter: "", chamberOpen: false, inscribe: { open: false, preset: [], text: "" }, armId: "", projectId: "", todayOpen: false, earlierOpen: false, lastProject: "", deployAsk: "", anywayAsk: "", abandonId: "", shell: null });
  resetStudioDefault();
  useDeps.setState({ list: [], byId: {} });
});

afterEach(() => act(() => useToastStore.setState({ toasts: [] })));

describe("first run and states", () => {
  it("asks for the repos folder before anything else, and picks it with the native dialog", async () => {
    await open({ settings: mkSettings({ reposFolder: "" }), projects: [] });
    expect(screen.getByText("Point me at your repos")).toBeTruthy();
    h.svc.ChooseReposFolder.mockResolvedValue("C:\\repos");
    await userEvent.click(screen.getByRole("button", { name: /Choose repos folder/ }));
    expect(h.svc.ChooseReposFolder).toHaveBeenCalledTimes(1);
  });

  it("names a missing Claude Code with the install hint (the app's DepsGate)", async () => {
    useDeps.getState().setAll([
      { id: "claude-code", name: "Claude Code", purpose: "", state: DepState.DepMissing, version: "", path: "", source: "" as never, managed: false, required: false, requiredBy: [], recommendedBy: [], installHint: "Install Claude Code, then sign in once", error: "", checkedAt: 0 },
      { id: "git", name: "Git", purpose: "", state: DepState.DepOK, version: "2", path: "git", source: "" as never, managed: false, required: false, requiredBy: [], recommendedBy: [], installHint: "", error: "", checkedAt: 0 },
    ]);
    await open();
    expect(await screen.findByText("Claude Code isn't installed")).toBeTruthy();
    expect(screen.getByText("Install Claude Code, then sign in once")).toBeTruthy();
    expect(screen.queryByText("Git isn't installed")).toBeNull();
  });

  it("shows the empty-queue line, and 'Arm a project to start' with no armed project", async () => {
    await open({ projects: [P2] });
    expect(screen.getByText("Nothing in the forge. Inscribe a feature.")).toBeTruthy();
    const dock = screen.getByTestId("inscribe-dock");
    expect(within(dock).getByText("Arm a project to start.")).toBeTruthy();
    await userEvent.click(within(dock).getByRole("button", { name: /Arm tierlistify/ }));
    expect(useFoundryView.getState().armId).toBe("p2");
  });

  it("raises a sunstone banner for a paused factory and a reached budget", async () => {
    await open({ status: mkStatus({ paused: true, budgetHit: "day" }) });
    const region = screen.getByRole("region", { name: "Factory status" });
    expect(within(region).getByText("The factory is paused")).toBeTruthy();
    expect(within(region).getByText("Budget reached")).toBeTruthy();
    await userEvent.click(within(region).getByRole("button", { name: /Resume/ }));
    expect(h.svc.PauseFactory).toHaveBeenCalledWith(false);
    await userEvent.click(within(region).getByRole("button", { name: "Raise" }));
    expect(useFoundry.getState().screen).toBe("settings");
  });
});

describe("header", () => {
  it("says which plan pays: Max plan, API spend, or a resting plan", () => {
    const now = 1_000_000;
    expect(billingView(mkStatus({ billing: "plan", todayUsd: 3 }), now).chips.map((c) => c.text)).toEqual(["Max plan"]);
    expect(billingView(mkStatus({ billing: "api", todayApiUsd: 3.2, todayUsd: 5 }), now).chips.map((c) => c.text)).toEqual(["API · $3.20 today"]);
    const resting = billingView(mkStatus({ billing: "api", todayApiUsd: 1, planRestsUntil: now + 3_600_000 }), now).chips;
    expect(resting.map((c) => c.id)).toEqual(["rest", "api"]);
    expect(resting[0]?.text).toMatch(/^Plan resting until \d/);
    expect(billingView(mkStatus({ planRestsUntil: now - 1 }), now).chips.map((c) => c.text)).toEqual(["Max plan"]);
  });

  it("shows Needs you, the billing chip and the agents meter", async () => {
    await open({ status: mkStatus({ needsYou: 2, running: 3, billing: "api", todayApiUsd: 3.2 }) });
    const header = screen.getByTestId("foundry-header");
    expect(within(header).getByText("Needs you (2)")).toBeTruthy();
    expect(within(header).getByText("API · $3.20 today")).toBeTruthy();
    expect(within(header).getByRole("img", { name: "3 of 4 agents running" })).toBeTruthy();
  });

  it("moves the secondary actions into More… when the header is narrow", async () => {
    h.width.value = 640;
    await open();
    const header = screen.getByTestId("foundry-header");
    expect(within(header).queryByRole("button", { name: /Ledger/ })).toBeNull();
    expect(within(header).getByRole("button", { name: /More/ })).toBeTruthy();
    expect(within(header).getByRole("button", { name: /Inscribe/ })).toBeTruthy();
  });

  it("Studio mode is the window's full screen: the settings default asks for it once, the toggle leaves it", async () => {
    const m = { id: "foundry", name: "Foundry", icon: "box", hidden: false } as ModuleView;
    useModules.setState({ list: [m], byId: { foundry: m } });
    useDesktop.getState().setArea({ w: 1600, h: 900 }, { w: 1600, h: 944 });
    const id = useDesktop.getState().open("foundry") as string;
    const handle = new MutableWindowHandle({ id, app: "foundry", focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 700 }, root: null });
    seed();
    render(
      <AppWindowContext.Provider value={handle}>
        <FoundryView />
      </AppWindowContext.Provider>,
    );
    await waitFor(() => expect(useDesktop.getState().windows[id]?.mode).toBe("fullscreen")); // the settings default
    await userEvent.click(await screen.findByRole("button", { name: "Leave Studio mode" }));
    expect(useDesktop.getState().windows[id]?.mode).toBe("maximized");
    useDesktop.getState().close(id);
  });
});

describe("queue", () => {
  const items = [
    mkItem("F-1", S.StageQueued, { priority: 1 }),
    mkItem("F-2", S.StageBuilding, { priority: 2 }),
    mkItem("F-3", S.StageSpecReview, { priority: 3 }),
    mkItem("F-4", S.StageQueued, { priority: 4 }),
    mkItem("F-5", S.StageStuck, { priority: 5, problem: { code: "internal", message: "The build timed out", hint: "Try again" } as never }),
    mkItem("F-6", S.StageDone, { doneAt: Date.now() }),
  ];

  it("lists what needs you first, then running, then queued by priority, and folds done items", async () => {
    await open({ items });
    expect(ids()).toEqual(["F-3", "F-5", "F-2", "F-1", "F-4"]);
    expect(screen.getByRole("button", { name: /Done today \(1\)/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Done today/ }));
    expect(ids()).toContain("F-6");
  });

  it("gives a needs-you row a gold edge and a running row its live activity", async () => {
    await open({ items });
    useFoundry.setState({ lastRun: { "F-2": { id: "r1", itemId: "F-2", kind: "build", activity: "editing src/app.ts", endedAt: 0, startedAt: 5 } as never } });
    expect((screen.getByTestId("item-F-3")).getAttribute("data-needs")).toBe("true");
    expect(await screen.findByText("editing src/app.ts")).toBeTruthy();
    expect((screen.getByTestId("item-F-5")).textContent).toContain("The build timed out");
  });

  it("searches by title and clears the filters", async () => {
    await open({ items: [mkItem("F-1", S.StageQueued, { title: "Dark mode" }), mkItem("F-2", S.StageQueued, { title: "CSV export" })] });
    await userEvent.type(screen.getByRole("textbox", { name: "Search items" }), "csv");
    expect(ids()).toEqual(["F-2"]);
    await userEvent.click(screen.getByRole("button", { name: "Show everything" }));
    expect(ids()).toEqual(["F-1", "F-2"]);
  });

  it("reorders queued items by drag with a priority between the neighbours", async () => {
    await open({ items: [mkItem("F-1", S.StageQueued, { priority: 1 }), mkItem("F-2", S.StageQueued, { priority: 2 }), mkItem("F-3", S.StageQueued, { priority: 3 })] });
    const dt = { setData: vi.fn(), getData: () => "F-3", effectAllowed: "", dropEffect: "", types: [] as string[] };
    fireEvent.dragStart(screen.getByTestId("item-F-3"), { dataTransfer: dt });
    // jsdom's drag events carry no pointer position, so the drop lands on the lower half: after F-1, before F-2.
    fireEvent.dragOver(screen.getByTestId("item-F-1"), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId("item-F-1"), { dataTransfer: dt });
    await waitFor(() => expect(h.svc.SetPriority).toHaveBeenCalledWith("F-3", 1.5));
  });

  it("virtualises long queues (only a window of rows is mounted)", async () => {
    const many = Array.from({ length: 400 }, (_, i) => mkItem(`F-${i + 1}`, S.StageQueued, { priority: i + 1 }));
    await open({ items: many });
    expect(screen.getAllByRole("option").length).toBeLessThan(60);
    expect(screen.getAllByRole("option").length).toBeGreaterThan(5);
  });
});

describe("keyboard", () => {
  async function select(id: string) {
    await userEvent.click(screen.getByTestId(`item-${id}`));
    expect(useFoundry.getState().selected).toBe(id);
  }

  it("J and K walk the queue, Enter and 1 to 5 open the chamber's tabs", async () => {
    await open({ items: [mkItem("F-1", S.StageQueued, { priority: 1 }), mkItem("F-2", S.StageQueued, { priority: 2 })] });
    await userEvent.keyboard("j");
    expect(useFoundry.getState().selected).toBe("F-1");
    await userEvent.keyboard("j");
    expect(useFoundry.getState().selected).toBe("F-2");
    await userEvent.keyboard("k");
    expect(useFoundry.getState().selected).toBe("F-1");
    await userEvent.keyboard("4");
    expect(useFoundry.getState().tab).toBe("changes");
    expect((screen.getByRole("tab", { name: /Changes/ })).getAttribute("aria-selected")).toBe("true");
    await userEvent.keyboard("t");
    expect(useFoundry.getState().tab).toBe("terminal");
  });

  it("A approves a spec at its gate, and a check at its gate", async () => {
    await open({ items: [mkItem("F-1", S.StageSpecReview, { specVersion: 2 }), mkItem("F-2", S.StageYourCheck, { priority: 2 })] });
    await select("F-1");
    await userEvent.keyboard("a");
    expect(h.svc.ApproveSpec).toHaveBeenCalledWith("F-1", 2);
    await select("F-2");
    await userEvent.keyboard("a");
    expect(h.svc.ApproveCheck).toHaveBeenCalledWith("F-2");
  });

  it("A on a ready item asks before deploying, then deploys", async () => {
    await open({ items: [mkItem("F-9", S.StageReady)] });
    await select("F-9");
    await userEvent.keyboard("a");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("npm run deploy")).toBeTruthy();
    expect(h.svc.Deploy).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Deploy" }));
    expect(h.svc.Deploy).toHaveBeenCalledWith(["F-9"], false);
  });

  it("offers Deploy anyway when the project is still settling", async () => {
    await open({ items: [mkItem("F-9", S.StageReady)] });
    h.svc.Deploy.mockRejectedValueOnce({ cause: JSON.stringify({ code: "conflict", message: "Other items are still working here (settling)" }) });
    await select("F-9");
    await userEvent.keyboard("a");
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Deploy" }));
    const anyway = await screen.findByRole("dialog", { name: "Deploy anyway?" });
    await userEvent.click(within(anyway).getByRole("button", { name: "Deploy anyway" }));
    await waitFor(() => expect(h.svc.Deploy).toHaveBeenLastCalledWith(["F-9"], true));
  });

  it("P pauses or resumes the item, and . pauses the whole factory", async () => {
    await open({ items: [mkItem("F-1", S.StageBuilding), mkItem("F-2", S.StagePaused, { priority: 2 })] });
    await select("F-1");
    await userEvent.keyboard("p");
    expect(h.svc.Pause).toHaveBeenCalledWith("F-1");
    await select("F-2");
    await userEvent.keyboard("p");
    expect(h.svc.Resume).toHaveBeenCalledWith("F-2");
    await userEvent.keyboard(".");
    expect(h.svc.PauseFactory).toHaveBeenCalledWith(true);
  });

  it("S asks the open tab to focus its note box", async () => {
    await open({ items: [mkItem("F-1", S.StageSpecReview)] });
    await select("F-1");
    const got = vi.fn();
    window.addEventListener(SEND_BACK_EVENT, got);
    await userEvent.keyboard("s");
    await waitFor(() => expect(got).toHaveBeenCalled());
    window.removeEventListener(SEND_BACK_EVENT, got);
    expect(useFoundry.getState().tab).toBe("spec");
  });

  it("Alt+Arrow moves a queued item and Ctrl+N opens Inscribe", async () => {
    await open({ items: [mkItem("F-1", S.StageQueued, { priority: 1 }), mkItem("F-2", S.StageQueued, { priority: 2 }), mkItem("F-3", S.StageQueued, { priority: 3 })] });
    await select("F-2");
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(h.svc.SetPriority).toHaveBeenCalledWith("F-2", 0);
    await userEvent.keyboard("{Control>}n{/Control}");
    expect(await screen.findByRole("dialog", { name: "Inscribe a feature" })).toBeTruthy();
  });

  it("does not act on letters while typing or while a dialog is open", async () => {
    await open({ items: [mkItem("F-1", S.StageBuilding)] });
    await select("F-1");
    await userEvent.type(screen.getByRole("textbox", { name: "Search items" }), "pj.");
    expect(h.svc.Pause).not.toHaveBeenCalled();
    expect(h.svc.PauseFactory).not.toHaveBeenCalled();
    useFoundryView.getState().openInscribe();
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("chamber", () => {
  it("shows a stuck item's problem and retries it", async () => {
    await open({ items: [mkItem("F-5", S.StageStuck, { problem: { code: "internal", message: "The build timed out", hint: "Try again" } as never })] });
    await userEvent.click(screen.getByTestId("item-F-5"));
    const chamber = screen.getByRole("complementary");
    expect(within(chamber).getByText("The build timed out")).toBeTruthy();
    await userEvent.click(within(chamber).getByRole("button", { name: /Retry/ }));
    expect(h.svc.Retry).toHaveBeenCalledWith("F-5");
  });

  it("abandons with a choice about commits and uncommitted changes", async () => {
    await open({ items: [mkItem("F-2", S.StageBuilding, { commits: ["a1", "b2"], touched: ["src/a.ts"] })] });
    await userEvent.click(screen.getByTestId("item-F-2"));
    await userEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: /Abandon/ }));
    const dialog = await screen.findByRole("dialog", { name: "Abandon F-2?" });
    await userEvent.click(within(dialog).getByRole("radio", { name: "Revert its commits" }));
    await userEvent.click(within(dialog).getByRole("radio", { name: "Discard these changes" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Abandon" }));
    expect(h.svc.Abandon).toHaveBeenCalledWith("F-2", { revert: true, discard: true });
  });

  it("offers Deploy and Mark done on a ready item, and Quick on a queued one", async () => {
    await open({ items: [mkItem("F-1", S.StageReady), mkItem("F-2", S.StageQueued, { priority: 2 })] });
    await userEvent.click(screen.getByTestId("item-F-1"));
    expect(within(screen.getByRole("complementary")).getByRole("button", { name: /^Deploy/ })).toBeTruthy();
    await userEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: /Mark done/ }));
    expect(h.svc.MarkDone).toHaveBeenCalledWith("F-1");
    await userEvent.click(screen.getByTestId("item-F-2"));
    await userEvent.click(within(screen.getByRole("complementary")).getByRole("switch", { name: /Quick/ }));
    expect(h.svc.SetQuick).toHaveBeenCalledWith("F-2", true);
  });

  it("overlays the queue at 1100 px and below, and Esc closes it", async () => {
    h.width.value = 1000;
    await open({ items: [mkItem("F-1", S.StageQueued)] });
    expect(screen.queryByRole("complementary")).toBeNull();
    await userEvent.click(screen.getByTestId("item-F-1"));
    expect((screen.getByRole("complementary")).getAttribute("data-overlay")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("sits beside the queue when there is room", async () => {
    h.width.value = 1180;
    await open({ items: [mkItem("F-1", S.StageQueued)] });
    await userEvent.click(screen.getByTestId("item-F-1"));
    expect((screen.getByRole("complementary")).getAttribute("data-overlay")).toBe("false");
  });
});

describe("conduit", () => {
  it("shows 13 stages with counts, and collapses to 5 families when narrow", async () => {
    h.width.value = 1000;
    await open({ items: [mkItem("F-1", S.StageQueued), mkItem("F-2", S.StageQueued, { priority: 2 }), mkItem("F-3", S.StageBuilding)] });
    const conduit = screen.getByTestId("conduit");
    expect(within(conduit).getAllByRole("button")).toHaveLength(13);
    expect(within(conduit).getByRole("button", { name: "Queued: 2" })).toBeTruthy();
    expect(within(conduit).getByRole("button", { name: "Building: 1" })).toBeTruthy();
    await userEvent.click(within(conduit).getByRole("button", { name: "Building: 1" }));
    expect(ids()).toEqual(["F-3"]);
  });

  it("collapses to the five families under 740 px and filters by family", async () => {
    h.width.value = 700;
    await open({ items: [mkItem("F-1", S.StageQueued), mkItem("F-3", S.StageBuilding), mkItem("F-4", S.StageFixing, { priority: 4 })] });
    const conduit = screen.getByTestId("conduit");
    expect(within(conduit).getAllByRole("button")).toHaveLength(5);
    expect(within(conduit).getByRole("button", { name: "Build: 2" })).toBeTruthy();
    await userEvent.click(within(conduit).getByRole("button", { name: "Build: 2" }));
    expect(ids()).toEqual(["F-3", "F-4"]);
  });
});

describe("reliquary", () => {
  it("lists projects (armed lit, unarmed dim, not-git said so), filters on click and counts needs-you", async () => {
    await open({
      projects: [P1, P2, mkProject("p3", { name: "notes", armed: false, scan: { ...P1.scan, isGit: false } })],
      items: [mkItem("F-1", S.StageSpecReview), mkItem("F-2", S.StageQueued, { projectId: "p2", priority: 2 })],
    });
    const nav = screen.getByRole("navigation", { name: "Projects" });
    expect(within(nav).getByRole("button", { name: /wizard-wars, armed, 1 need you/ })).toBeTruthy();
    expect(within(nav).getByRole("button", { name: /tierlistify, not armed/ })).toBeTruthy();
    expect(within(nav).getByRole("button", { name: /notes, not armed, not a git repo/ })).toBeTruthy();
    await userEvent.click(within(nav).getByRole("button", { name: /^tierlistify, not armed/ }));
    expect(ids()).toEqual(["F-2"]);
    await userEvent.click(within(nav).getByRole("button", { name: /Rescan/ }));
    expect(h.svc.Rescan).toHaveBeenCalledWith("");
  });
});

describe("inscribe", () => {
  it("adds one item from the dock into the last-used armed project", async () => {
    h.svc.AddItems.mockResolvedValue([mkItem("F-7", S.StageQueued)]);
    await open();
    const dock = screen.getByTestId("inscribe-dock");
    await userEvent.type(within(dock).getByRole("textbox", { name: "New feature request" }), "Add dark mode");
    await userEvent.click(within(dock).getByRole("button", { name: "Add" }));
    expect(h.svc.AddItems).toHaveBeenCalledWith([{ projectId: "p1", request: "Add dark mode", quick: false }]);
  });

  it("offers 'Add N items' for a pasted list and adds one item each", async () => {
    h.svc.AddItems.mockResolvedValue([]);
    await open();
    const dock = screen.getByTestId("inscribe-dock");
    fireEvent.change(within(dock).getByRole("textbox", { name: "New feature request" }), { target: { value: "- Dark mode\n- CSV export\n- Fix the footer" } });
    await userEvent.click(within(dock).getByRole("button", { name: "Add 3 items" }));
    expect(h.svc.AddItems).toHaveBeenCalledWith([
      { projectId: "p1", request: "Dark mode", quick: false },
      { projectId: "p1", request: "CSV export", quick: false },
      { projectId: "p1", request: "Fix the footer", quick: false },
    ]);
  });

  it("only offers armed projects and carries the Quick switch", async () => {
    h.svc.AddItems.mockResolvedValue([]);
    await open();
    useFoundryView.getState().openInscribe({ text: "Quick thing" });
    const dialog = await screen.findByRole("dialog", { name: "Inscribe a feature" });
    const options = within(within(dialog).getByRole("combobox", { name: "Project" })).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["wizard-wars"]);
    await userEvent.click(within(dialog).getByRole("switch", { name: /Quick/ }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(h.svc.AddItems).toHaveBeenCalledWith([{ projectId: "p1", request: "Quick thing", quick: true }]);
  });

  it("turns dropped .md and .txt files into items to inscribe, one each", async () => {
    h.readText.mockImplementation(async (p: string) => (p.endsWith("a.md") ? "Feature A" : "Feature B"));
    await open();
    act(() => useUI.getState().handOff({ moduleId: "foundry", inputs: ["C:\\lib\\a.md", "C:\\lib\\b.txt", "C:\\lib\\pic.png"] }));
    const dialog = await screen.findByRole("dialog", { name: "Inscribe a feature" });
    expect(within(dialog).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Feature A", "Feature B"]);
    expect(h.readText).toHaveBeenCalledTimes(2);
  });
});

describe("arming", () => {
  it("shows the mode cards, computes the approval through the service and arms", async () => {
    const saved = { ...P2, mode: "acceptEdits" };
    h.svc.SaveProject.mockResolvedValue(saved);
    h.svc.ApprovalHash.mockResolvedValue("hash-1");
    h.svc.ArmProject.mockResolvedValue({ ...saved, armed: true });
    await open();
    act(() => useFoundryView.getState().setArmId("p2"));
    const dialog = await screen.findByRole("dialog", { name: "Arm tierlistify" });
    expect(within(dialog).getByText("Any command runs, as you")).toBeTruthy();
    expect((within(dialog).getByRole("radio", { name: /Bypass/ })).getAttribute("aria-checked")).toBe("true");
    expect(within(dialog).getByText(/Agents run as you and can change any file in this folder/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("radio", { name: /Accept edits/ }));
    expect(within(dialog).getByRole("textbox", { name: "Allowed commands" })).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Arm" }));
    await waitFor(() => expect(h.svc.ArmProject).toHaveBeenCalledWith("p2", "hash-1"));
    expect(h.svc.SaveProject).toHaveBeenCalledWith(expect.objectContaining({ id: "p2", mode: "acceptEdits" }));
    expect(h.svc.ApprovalHash).toHaveBeenCalledWith(saved);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useFoundry.getState().projects.p2?.armed).toBe(true);
  });

  it("edits the deploy command as argv from the project sheet and shows the mode prominently", async () => {
    h.svc.SaveProject.mockImplementation(async (p: unknown) => p);
    await open();
    act(() => useFoundryView.getState().setProjectId("p1"));
    const dialog = await screen.findByRole("dialog", { name: "wizard-wars" });
    expect((within(dialog).getByRole("region", { name: "Permission mode" })).textContent).toContain("Bypass");
    const field = within(dialog).getByRole("textbox", { name: "Deploy command" });
    await userEvent.clear(field);
    await userEvent.type(field, 'scripts/ship.sh "to prod"');
    expect(within(dialog).getByText("to prod")).toBeTruthy();
    expect(within(dialog).getByText(/disarms this project/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(h.svc.SaveProject).toHaveBeenCalledWith(expect.objectContaining({ deployCmd: ["scripts/ship.sh", "to prod"] }));
  });
});

describe("settings", () => {
  it("stores a pasted key through the service and shows only its last 4 characters", async () => {
    h.svc.SetAPIKey.mockResolvedValue(mkSettings({ apiKeySource: "stored", apiKeyHint: "1234" }));
    await open();
    act(() => useFoundry.getState().setScreen("settings"));
    const input = await screen.findByLabelText("API key");
    expect((input).getAttribute("type")).toBe("password");
    await userEvent.type(input, "sk-ant-secret-1234");
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(h.svc.SetAPIKey).toHaveBeenCalledWith("sk-ant-secret-1234");
    expect(await screen.findByText("Stored key ends in 1234")).toBeTruthy();
    expect(screen.queryByDisplayValue("sk-ant-secret-1234")).toBeNull();
    expect(document.body.textContent).not.toContain("sk-ant-secret");
  });

  it("saves changed settings together and resets models to the defaults", async () => {
    h.svc.SaveSettings.mockImplementation(async (s: unknown) => s);
    await open();
    act(() => useFoundry.getState().setScreen("settings"));
    expect(await screen.findByRole("heading", { name: "Models" })).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText("Build model"), "opus");
    expect(screen.getByRole("region", { name: "Unsaved changes" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.svc.SaveSettings).toHaveBeenCalledTimes(1);
    const sent = h.svc.SaveSettings.mock.calls[0]?.[0] as ReturnType<typeof mkSettings>;
    expect(sent.defaults.models?.build).toBe("opus");
    expect(sent.defaults.models?.verify).toBe("haiku");
  });

  it("picks the key source", async () => {
    h.svc.SaveSettings.mockImplementation(async (s: unknown) => s);
    await open();
    act(() => useFoundry.getState().setScreen("settings"));
    await userEvent.click(await screen.findByRole("radio", { name: /Use ANTHROPIC_API_KEY from my environment/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(h.svc.SaveSettings).toHaveBeenCalledWith(expect.objectContaining({ apiKeySource: "env" }));
  });
});

describe("completion toasts", () => {
  it("announces an item that reaches a gate while another is open, with an Open item action", async () => {
    await open({ items: [mkItem("F-1", S.StageBuilding), mkItem("F-2", S.StageBuilding, { priority: 2 })] });
    await userEvent.click(screen.getByTestId("item-F-1"));
    act(() => useFoundry.getState().putItem(mkItem("F-2", S.StageSpecReview, { priority: 2 })));
    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.title).toContain("F-2");
    expect(toasts[0]?.action?.label).toBe("Open item");
    act(() => toasts[0]?.action?.onClick());
    expect(useFoundry.getState().selected).toBe("F-2");
  });

  it("stays quiet about the item you are looking at, and about what was already there", async () => {
    await open({ items: [mkItem("F-1", S.StageBuilding), mkItem("F-3", S.StageYourCheck, { priority: 3 })] });
    await userEvent.click(screen.getByTestId("item-F-1"));
    act(() => useFoundry.getState().putItem(mkItem("F-1", S.StageYourCheck)));
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
