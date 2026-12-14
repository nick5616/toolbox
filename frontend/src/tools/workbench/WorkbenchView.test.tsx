import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wb = vi.hoisted(() => ({
  Projects: vi.fn(),
  Create: vi.fn(),
  Open: vi.fn(),
  AddAction: vi.fn(),
  SetActionsDone: vi.fn(),
  ClearDone: vi.fn(),
  AddLog: vi.fn(),
  Log: vi.fn(),
  AddMetric: vi.fn(),
  AddPoint: vi.fn(),
  StartTimer: vi.fn(),
  StopTimer: vi.fn(),
  RecordFocus: vi.fn(),
  AddFiles: vi.fn(),
  SetStatus: vi.fn(),
  Rename: vi.fn(),
  SetGoal: vi.fn(),
  MakeTimelapse: vi.fn(),
  AddPictures: vi.fn(),
}));
const focus = vi.hoisted(() => ({ Profiles: vi.fn(), Settings: vi.fn(), Start: vi.fn() }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    WorkbenchService: wb,
    FocusService: focus,
    FilesService: { PickWith: async () => [] },
    LibraryService: { Detail: async () => ({ output: { id: "" } }) },
  };
});

import { WorkbenchStatus, type WorkbenchCard, type WorkbenchProject } from "@/lib/api";
import WorkbenchView from "./WorkbenchView";

const card = (over: Partial<WorkbenchCard>): WorkbenchCard => ({
  id: "p1", name: "Synth build", status: WorkbenchStatus.StatusActive, goal: "A four-voice synth", cover: "", openActions: 2, doneActions: 1,
  nextAction: "Solder the filter board", totalMs: 90 * 60_000, running: false, lastLogAt: 0, stalled: false, spark: [80, 90], updatedAt: 2, ...over,
});

const project = (over: Partial<WorkbenchProject["doc"]> = {}): WorkbenchProject => ({
  id: "p1", name: "Synth build", notePath: "", totalMs: 0, stalled: false, missing: [], createdAt: 1, updatedAt: 1,
  doc: {
    version: 1, status: WorkbenchStatus.StatusActive, goal: "A four-voice synth", actions: [], files: [], sessions: [], metrics: [], wall: [],
    noteFile: "Projects/Synth build.md", lastLogAt: 0, timerStartedAt: 0, ...over,
  },
});

beforeEach(() => {
  for (const f of [...Object.values(wb), ...Object.values(focus)]) f.mockReset();
  wb.Projects.mockResolvedValue([card({}), card({ id: "p2", name: "Old radio", stalled: true, goal: "", nextAction: "" })]);
  wb.Open.mockResolvedValue(project());
  wb.Log.mockResolvedValue([]);
  focus.Profiles.mockResolvedValue([{ id: "f1", name: "Deep work", rules: [], updatedAt: 1 }]);
  focus.Settings.mockResolvedValue({ lastProfileId: "f1", defaultStrength: "firm" });
});
afterEach(() => cleanup());

describe("the wall", () => {
  it("shows every project as a card; stalled ones are marked", async () => {
    render(<WorkbenchView moduleId="workbench" />);
    const cards = await screen.findAllByTestId("project-card");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.getAttribute("data-stalled")).toBe("false");
    expect(cards[1]?.getAttribute("data-stalled")).toBe("true");
    expect(screen.getByText("Solder the filter board")).toBeTruthy();
    expect(screen.getAllByText("1 h 30 min").length).toBeGreaterThan(0);
  });

  it("starts a project and opens it", async () => {
    const user = userEvent.setup();
    wb.Create.mockResolvedValue(project());
    render(<WorkbenchView moduleId="workbench" />);
    await screen.findAllByTestId("project-card");
    await user.type(screen.getByLabelText("Project name"), "Garden bench");
    await user.click(screen.getByRole("button", { name: /Start project/ }));
    await waitFor(() => expect(wb.Create).toHaveBeenCalledWith("Garden bench", ""));
    expect(await screen.findByLabelText("Project sections")).toBeTruthy();
  });

  it("explains an empty bench", async () => {
    wb.Projects.mockResolvedValue([]);
    render(<WorkbenchView moduleId="workbench" />);
    expect(await screen.findByText("Nothing on the bench yet")).toBeTruthy();
  });
});

async function openProject(doc: Partial<WorkbenchProject["doc"]> = {}) {
  wb.Open.mockResolvedValue(project(doc));
  const user = userEvent.setup();
  render(<WorkbenchView moduleId="workbench" />);
  await user.click((await screen.findAllByTestId("project-card"))[0]!);
  await screen.findByLabelText("Project sections");
  return user;
}

describe("a project", () => {
  it("adds and checks next actions", async () => {
    const user = await openProject();
    const act = { id: "a1", text: "Order parts", done: false, createdAt: 1, doneAt: 0 };
    wb.AddAction.mockResolvedValue(project({ actions: [act] }));
    await user.type(screen.getByLabelText("New next action"), "Order parts");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(wb.AddAction).toHaveBeenCalledWith("p1", "Order parts"));
    expect(await screen.findByText("Order parts")).toBeTruthy();
    wb.SetActionsDone.mockResolvedValue(project({ actions: [{ ...act, done: true, doneAt: 5 }] }));
    await user.click(screen.getByRole("checkbox", { name: /Mark "Order parts" as done/ }));
    await waitFor(() => expect(wb.SetActionsDone).toHaveBeenCalledWith("p1", ["a1"], true));
    expect(await screen.findByRole("button", { name: /Clear 1 done/ })).toBeTruthy();
  });

  it("writes a log entry and shows the log file", async () => {
    const user = await openProject();
    await user.click(screen.getByRole("radio", { name: "Log" }));
    wb.AddLog.mockResolvedValue(project({ lastLogAt: 10 }));
    wb.Log.mockResolvedValue([{ heading: "2026-12-14 10:00", body: "Cut the legs", at: 10 }]);
    await user.type(screen.getByLabelText("Log entry"), "Cut the legs");
    await user.click(screen.getByRole("button", { name: /Add to log/ }));
    await waitFor(() => expect(wb.AddLog).toHaveBeenCalledWith("p1", "Cut the legs", []));
    expect(await screen.findByText("Cut the legs", { selector: "p" })).toBeTruthy();
  });

  it("tracks a number and draws its reading", async () => {
    const user = await openProject();
    await user.click(screen.getByRole("radio", { name: "Numbers" }));
    const metric = { id: "m1", name: "BPM", unit: "bpm", points: [] as Array<{ at: number; value: number }> };
    wb.AddMetric.mockResolvedValue(project({ metrics: [metric] }));
    await user.type(screen.getByLabelText("Number to track"), "BPM");
    await user.click(screen.getByRole("button", { name: "Track" }));
    await waitFor(() => expect(wb.AddMetric).toHaveBeenCalledWith("p1", "BPM", ""));
    wb.AddPoint.mockResolvedValue(project({ metrics: [{ ...metric, points: [{ at: 1, value: 80 }, { at: 2, value: 95 }] }] }));
    await user.type(await screen.findByLabelText("New BPM reading"), "95");
    await user.click(screen.getByRole("button", { name: "Record" }));
    await waitFor(() => expect(wb.AddPoint).toHaveBeenCalledWith("p1", "m1", 95, 0));
    expect(await screen.findByText("95 bpm")).toBeTruthy();
    expect(screen.getByRole("img", { name: "BPM over time" })).toBeTruthy();
  });

  it("starts a Focus session for the project and records it", async () => {
    const user = await openProject();
    await user.click(screen.getByRole("radio", { name: "Time" }));
    focus.Start.mockResolvedValue({ id: "s1", startedAt: 1000, endsAt: 1000 + 50 * 60_000 });
    wb.RecordFocus.mockResolvedValue(project());
    const start = await screen.findByRole("button", { name: /Start Focus session/ });
    await waitFor(() => expect(start.getAttribute("aria-disabled")).not.toBe("true"));
    await user.click(start);
    await waitFor(() => expect(focus.Start).toHaveBeenCalled());
    expect(focus.Start.mock.calls[0]?.[0]).toMatchObject({ profileId: "f1", minutes: 50, until: 0 });
    await waitFor(() => expect(wb.RecordFocus).toHaveBeenCalledWith("p1", "s1", 1000, 1000 + 50 * 60_000));
  });

  it("offers Focus Lock setup when there are no profiles", async () => {
    focus.Profiles.mockResolvedValue([]);
    const user = await openProject();
    await user.click(screen.getByRole("radio", { name: "Time" }));
    expect(await screen.findByRole("button", { name: "Open Focus Lock" })).toBeTruthy();
  });

  it("needs two pictures before it offers a timelapse", async () => {
    const user = await openProject({ wall: [{ id: "w1", path: "C:\\a.jpg", at: 1, caption: "" }] });
    await user.click(screen.getByRole("radio", { name: "Wall" }));
    const btn = await screen.findByRole("button", { name: /Make a timelapse/ });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
  });

  it("goes back to the wall", async () => {
    const user = await openProject();
    await user.click(screen.getByRole("button", { name: /Projects/ }));
    expect(await screen.findAllByTestId("project-card")).toHaveLength(2);
  });
});
