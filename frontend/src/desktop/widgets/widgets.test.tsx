import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lib = vi.hoisted(() => ({
  Open: vi.fn(),
  Reveal: vi.fn(),
  RevealPath: vi.fn(),
  SaveCopy: vi.fn(),
  Places: vi.fn(),
  Status: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    LibraryService: { ...actual.LibraryService, Open: lib.Open, Reveal: lib.Reveal, RevealPath: lib.RevealPath, SaveCopy: lib.SaveCopy, Places: lib.Places },
    FoundryService: { ...actual.FoundryService, Status: lib.Status },
  };
});
vi.mock("@/views/library/previews/ItemThumb", () => ({ ItemThumb: ({ item }: { item: { name: string } }) => <span data-testid="thumb">{item.name}</span> }));

import { CellStatus, JobStatus, ModuleStatus, OutputKind, RunStatus, WaitKind, type Descriptor, type Job, type LibraryProject, type Output } from "@/lib/api";
import { PATHS_MIME } from "@/lib/fileDrag";
import { EMPTY_STATUS, useFoundry } from "@/foundry/state";
import { EMPTY_FOCUS_STATE, useFocus } from "@/state/focus";
import { useJobs } from "@/state/jobs";
import { useLibrary } from "@/state/library";
import { useModules } from "@/state/modules";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { usePrefs, WIDGET_IDS } from "../prefs";
import { useDesktop } from "../store";
import { formatNext } from "./NextWidget";
import { resetPlacesThrottle } from "./usePlaces";
import { moveWidget, setWidgetOn } from "./model";
import { WidgetStack } from "./Today";
import { Widgets } from "./Widgets";

function mod(id: string, name = id): Descriptor {
  return { id, name, tagline: "", description: "", icon: "box", status: ModuleStatus.StatusReady, accepts: { extensions: [".mp3"], urls: false }, requires: null, recommends: null } as Descriptor;
}

let seq = 0;
function job(p: Partial<Job>): Job {
  return { id: `j${++seq}`, moduleId: "stems", title: "A job", status: JobStatus.JobRunning, progress: 0.5, message: "", inputs: [], outputs: [], error: "", createdAt: seq, startedAt: 0, finishedAt: 0, ...p } as Job;
}
function setJobs(...jobs: Job[]) {
  useJobs.setState({ byId: Object.fromEntries(jobs.map((j) => [j.id, { ...j, inputs: j.inputs ?? [], outputs: j.outputs ?? [] }])) as never });
}
function out(id: string, name: string, extra: Partial<Output> = {}): Output {
  return { id, jobId: "", moduleId: "stems", path: `/lib/${name}`, name, kind: OutputKind.KindImage, sizeBytes: 1, createdAt: 1, tags: [], missing: false, ...extra } as Output;
}
function project(id: string, name: string, moduleId: string, updatedAt: number): LibraryProject {
  return { id, kind: "x", moduleId, name, thumb: "", render: "", updatedAt } as unknown as LibraryProject;
}

const section = (name: string) => screen.getByRole("region", { name });
const isEmpty = (name: string) => section(name).hasAttribute("data-empty");

beforeEach(() => {
  Object.values(lib).forEach((f) => f.mockReset());
  lib.Open.mockResolvedValue(undefined);
  lib.Places.mockResolvedValue({ projects: [], savedMasks: [] });
  lib.Status.mockRejectedValue(new Error("no foundry"));
  resetPlacesThrottle();
  useModules.getState().setAll([mod("stems", "Stems"), mod("picks", "Picks"), mod("foundry", "Foundry"), mod("pipelines", "Pipelines")]);
  setJobs();
  useLibrary.setState({ items: [], places: null });
  usePipelines.setState({ entries: [], runs: {}, tab: "pipelines", selectedPipelineId: null });
  useFoundry.setState({ status: EMPTY_STATUS });
  useFocus.setState({ state: EMPTY_FOCUS_STATE });
  usePrefs.setState({ widgets: WIDGET_IDS.map((id) => ({ id, on: true })) });
  useUI.setState({ view: "desktop", handoff: null, seenFailed: [] });
  useDesktop.setState({ area: { w: 1600, h: 900 } });
});

afterEach(() => cleanup());

describe("the stack", () => {
  it("renders the widgets in the saved order, each silent when empty", () => {
    render(<WidgetStack />);
    const sections = screen.getAllByRole("region").map((s) => s.getAttribute("data-widget"));
    expect(sections).toEqual(["jobs", "needs", "results", "continue", "next"]);
    for (const name of ["Working on it", "Needs you", "Latest results", "Pick up again", "Next up"]) expect(isEmpty(name)).toBe(true);
    // An empty widget is only its header.
    expect(section("Working on it").querySelectorAll("button")).toHaveLength(1);
  });

  it("follows on/off and order from the prefs", () => {
    usePrefs.setState({ widgets: moveWidget(setWidgetOn(usePrefs.getState().widgets, "needs", false), "next", -1) });
    render(<WidgetStack compact />);
    expect(screen.getAllByRole("region").map((s) => s.getAttribute("data-widget"))).toEqual(["jobs", "results", "next", "continue"]);
  });

  it("the menu hides a widget and moves it", async () => {
    render(<WidgetStack />);
    fireEvent.click(screen.getByRole("button", { name: "Latest results options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move up" }));
    expect(usePrefs.getState().widgets.map((w) => w.id).slice(0, 3)).toEqual(["jobs", "results", "needs"]);
    fireEvent.click(screen.getByRole("button", { name: "Latest results options" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Hide" }));
    expect(usePrefs.getState().widgets.find((w) => w.id === "results")?.on).toBe(false);
    expect(screen.queryByRole("region", { name: "Latest results" })).toBeNull();
  });

  it("moving skips widgets that are off, and stops at the ends", () => {
    const w = setWidgetOn(usePrefs.getState().widgets, "needs", false);
    expect(moveWidget(w, "results", -1).map((x) => x.id).slice(0, 3)).toEqual(["results", "needs", "jobs"]);
    expect(moveWidget(w, "jobs", -1)).toBe(w);
    expect(moveWidget(w, "resurface", 1)).toBe(w);
  });
});

describe("the column", () => {
  it("is a 320 px column only when the desktop is at least 1280 wide", () => {
    const { container, rerender } = render(<Widgets />);
    expect(container.querySelector("[data-region=widgets]")).not.toBeNull();
    useDesktop.setState({ area: { w: 1279, h: 900 } });
    rerender(<Widgets />);
    expect(container.querySelector("[data-region=widgets]")).toBeNull();
  });

  it("is absent with every widget off, and drops on it go to the chooser", () => {
    const { container } = render(<Widgets />);
    expect(container.querySelector("[data-region=widgets]")?.id.startsWith("desktop-drop")).toBe(true);
    usePrefs.setState({ widgets: usePrefs.getState().widgets.map((w) => ({ ...w, on: false })) });
    cleanup();
    const again = render(<Widgets />);
    expect(again.container.querySelector("[data-region=widgets]")).toBeNull();
  });
});

describe("Working on it", () => {
  it("lists running and queued jobs, then the last three finished; quiet jobs never show", () => {
    setJobs(
      job({ id: "run", title: "Downloading", progress: 0.62 }),
      job({ id: "q", title: "Stems waiting", status: JobStatus.JobQueued, progress: 0 }),
      job({ id: "quiet", title: "Background", quiet: true }),
      job({ id: "d1", title: "Done 1", status: JobStatus.JobDone, finishedAt: 10 }),
      job({ id: "d2", title: "Done 2", status: JobStatus.JobDone, finishedAt: 20 }),
      job({ id: "d3", title: "Done 3", status: JobStatus.JobDone, finishedAt: 30 }),
      job({ id: "d4", title: "Done 4", status: JobStatus.JobFailed, finishedAt: 40, error: "boom" }),
    );
    render(<WidgetStack />);
    const w = within(section("Working on it"));
    expect(w.getByText("Downloading")).toBeTruthy();
    expect(w.getByText("62%")).toBeTruthy();
    expect(w.getByText("queued")).toBeTruthy();
    expect(w.queryByText("Background")).toBeNull();
    expect(w.getByText("Done 4")).toBeTruthy();
    expect(w.getByText("boom")).toBeTruthy();
    expect(w.getByText("Done 3")).toBeTruthy();
    expect(w.getByText("Done 2")).toBeTruthy();
    expect(w.queryByText("Done 1")).toBeNull();
    expect(isEmpty("Working on it")).toBe(false);
  });

  it("cancels a running job and a click opens its app", () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    useJobs.setState({ cancel } as never);
    setJobs(job({ id: "run", title: "Downloading" }));
    render(<WidgetStack />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel Downloading" }));
    expect(cancel).toHaveBeenCalledWith("run");
    fireEvent.click(screen.getByText("Downloading"));
    expect(useUI.getState().view).toBe("stems");
  });

  it("finished rows reveal and open the result", () => {
    setJobs(job({ id: "d", title: "Done", status: JobStatus.JobDone, finishedAt: 5, outputs: [out("o1", "x.png")] }));
    render(<WidgetStack />);
    lib.Reveal.mockResolvedValue(undefined);
    fireEvent.click(within(section("Working on it")).getByRole("button", { name: /Show in|Reveal/ }));
    expect(lib.Reveal).toHaveBeenCalledWith("o1");
    fireEvent.click(within(section("Working on it")).getByRole("button", { name: "Open" }));
    expect(lib.Open).toHaveBeenCalledWith("o1");
  });
});

describe("Needs you", () => {
  const waitingRun = (id: string, pipelineId: string, name: string) => ({
    id,
    pipelineId,
    name,
    status: RunStatus.RunRunning,
    createdAt: 1,
    steps: [{ id: "s1", type: "stems" }],
    items: [{ cells: [{ status: CellStatus.CellWaiting, wait: WaitKind.WaitCheck, jobIds: [], inputs: [], files: [] }], merged: [], vars: {} }],
  });

  it("groups waiting pipeline steps by pipeline and opens Pipelines → Needs you", () => {
    usePipelines.setState({ runs: { r1: waitingRun("r1", "p1", "Proofs") as never, r2: waitingRun("r2", "p1", "Proofs") as never, r3: waitingRun("r3", "p2", "Morning") as never } });
    render(<WidgetStack />);
    const w = within(section("Needs you"));
    expect(w.getByText("2 steps waiting for you")).toBeTruthy();
    expect(w.getByText("1 step waiting for you")).toBeTruthy();
    fireEvent.click(w.getByText("Morning"));
    expect(useUI.getState().view).toBe("pipelines");
    expect(usePipelines.getState().tab).toBe("needs");
  });

  it("shows Foundry items waiting for review and opens Foundry", () => {
    useFoundry.setState({ status: { ...EMPTY_STATUS, needsYou: 3 } });
    render(<WidgetStack />);
    fireEvent.click(within(section("Needs you")).getByText("3 items waiting for you"));
    expect(useUI.getState().view).toBe("foundry");
  });

  it("offers a Picks session left recently, not an old one, and opens that project", async () => {
    useLibrary.setState({ places: { projects: [project("pk1", "Shoot A", "picks", Date.now() - 3600_000), project("pk2", "Old shoot", "picks", Date.now() - 30 * 86_400_000)], savedMasks: [] } as never });
    render(<WidgetStack />);
    const w = within(section("Needs you"));
    expect(w.queryByText("Old shoot")).toBeNull();
    fireEvent.click(w.getByText("Shoot A"));
    expect(useUI.getState().handoff).toEqual({ moduleId: "picks", inputs: [], project: { id: "pk1" } });
  });

  it("lists failed jobs you have not seen, and dismissing marks them seen", () => {
    setJobs(job({ id: "f1", title: "Upscale photo", status: JobStatus.JobFailed, finishedAt: 5, error: "No GPU" }));
    render(<WidgetStack />);
    expect(within(section("Needs you")).getByText("No GPU")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Upscale photo" }));
    expect(useUI.getState().seenFailed).toContain("f1");
    expect(isEmpty("Needs you")).toBe(true);
  });
});

describe("Latest results", () => {
  it("shows the last 12 that exist as a grid", () => {
    useLibrary.setState({ items: [...Array.from({ length: 14 }, (_, i) => out(`o${i}`, `r${i}.png`)), out("gone", "gone.png", { missing: true })].map((o) => ({ ...o, tags: [] })) as never });
    render(<WidgetStack />);
    expect(within(section("Latest results")).getAllByTestId("thumb")).toHaveLength(12);
  });

  it("a thumbnail is a file drag source, double-click opens it", () => {
    useLibrary.setState({ items: [{ ...out("o1", "fox.png"), tags: [] }] as never });
    render(<WidgetStack />);
    const cell = screen.getByRole("listitem", { name: "fox.png" });
    expect(cell.getAttribute("draggable")).toBe("true");
    const data: Record<string, string> = {};
    const ev = createEvent.dragStart(cell, { dataTransfer: { setData: (k: string, v: string) => (data[k] = v), effectAllowed: "" } } as never);
    fireEvent(cell, ev);
    expect(JSON.parse(data[PATHS_MIME] ?? "[]")).toEqual(["/lib/fox.png"]);
    fireEvent.doubleClick(cell);
    expect(lib.Open).toHaveBeenCalledWith("o1");
  });

  it("right-click shows Send to, Reveal, Open and Save a copy", () => {
    useLibrary.setState({ items: [{ ...out("o1", "fox.png"), tags: [] }] as never });
    render(<WidgetStack />);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "fox.png" }), { clientX: 30, clientY: 30 });
    const pop = within(screen.getByRole("dialog", { name: "Actions for fox.png" }));
    expect(pop.getByRole("button", { name: "Send to…" })).toBeTruthy();
    expect(pop.getByRole("button", { name: /Show in|Reveal/ })).toBeTruthy();
    expect(pop.getByRole("button", { name: "Open" })).toBeTruthy();
    fireEvent.click(pop.getByRole("button", { name: "Save a copy…" }));
    expect(lib.SaveCopy).toHaveBeenCalledWith("o1", "/lib/fox.png");
  });
});

describe("Pick up again", () => {
  it("shows the five newest projects and opens one in its tool", async () => {
    const projects = Array.from({ length: 7 }, (_, i) => project(`p${i}`, `Project ${i}`, "stems", 1000 + i));
    lib.Places.mockResolvedValue({ projects, savedMasks: [] });
    render(<WidgetStack />);
    const w = within(section("Pick up again"));
    await waitFor(() => expect(w.getByText("Project 6")).toBeTruthy());
    expect(w.getByText("Project 2")).toBeTruthy();
    expect(w.queryByText("Project 1")).toBeNull();
    fireEvent.click(w.getByText("Project 6"));
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: [], project: { id: "p6" } });
  });

  it("reloads when a new output arrives, at most once a second", async () => {
    render(<WidgetStack />);
    await waitFor(() => expect(lib.Places).toHaveBeenCalledTimes(1));
    useLibrary.setState({ items: [{ ...out("o1", "a.png"), tags: [] }] as never });
    useLibrary.setState({ items: [{ ...out("o2", "b.png"), tags: [] }] as never });
    expect(lib.Places).toHaveBeenCalledTimes(1);
  });
});

describe("Next up", () => {
  const entry = (id: string, name: string, next: number, watch = false) =>
    ({ pipeline: { id, name }, check: { ready: true }, watch: { active: watch, message: "" }, schedule: { active: next > 0, next, message: "" } }) as never;

  it("lists the next three scheduled fires, soonest first", () => {
    const now = Date.now();
    usePipelines.setState({ entries: [entry("a", "Late", now + 5 * 3600_000), entry("b", "Soon", now + 3600_000), entry("c", "Mid", now + 2 * 3600_000), entry("d", "Latest", now + 9 * 3600_000)] });
    render(<WidgetStack />);
    const names = within(section("Next up"))
      .getAllByRole("button")
      .map((b) => b.textContent ?? "")
      .filter((t) => /Soon|Mid|Late|Latest/.test(t));
    expect(names).toHaveLength(3);
    expect(names[0]).toContain("Soon");
    expect(names[2]).toContain("Late");
    expect(within(section("Next up")).queryByText("Latest")).toBeNull();
  });

  it("counts watch folders and opens Pipelines", () => {
    usePipelines.setState({ entries: [entry("a", "Inbox", 0, true), entry("b", "Camera", 0, true)] });
    render(<WidgetStack />);
    fireEvent.click(within(section("Next up")).getByText("2 watch folders"));
    expect(useUI.getState().view).toBe("pipelines");
  });

  it("shows a Focus session with its minutes and opens Focus", () => {
    useFocus.setState({ state: { ...EMPTY_FOCUS_STATE, session: { endedAt: 0, endsAt: Date.now() + 25 * 60_000 } as never } });
    render(<WidgetStack />);
    const w = within(section("Next up"));
    expect(w.getByText(/min left/)).toBeTruthy();
    fireEvent.click(w.getByText("Focus session"));
    expect(useUI.getState().view).toBe("focus");
  });

  it("formats times as today, tomorrow, weekday and date", () => {
    const base = new Date(2026, 11, 14, 9, 0).getTime(); // Monday
    const at = (days: number, h: number) => new Date(2026, 11, 14 + days, h, 30).getTime();
    expect(formatNext(at(0, 11), base)).not.toMatch(/Tomorrow/);
    expect(formatNext(at(1, 7), base)).toMatch(/^Tomorrow /);
    expect(formatNext(at(3, 7), base)).toMatch(/^\w{3} /);
    expect(formatNext(at(10, 7), base)).toMatch(/^\w{3} \d+ /);
  });
});
