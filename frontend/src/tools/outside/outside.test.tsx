import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  Check: vi.fn(async () => ({})),
  Launch: vi.fn(async () => undefined),
  OpenFolder: vi.fn(async () => undefined),
  Enqueue: vi.fn(async () => [{ id: "j9" }]),
}));
const lib = vi.hoisted(() => ({ Reveal: vi.fn(async () => undefined), RevealPath: vi.fn(async () => undefined), Open: vi.fn(async () => undefined), SaveCopy: vi.fn(async () => "") }));
const settings = vi.hoisted(() => ({ ModuleState: vi.fn(async () => ""), SetModuleState: vi.fn(async () => undefined) }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    OutsideService: svc,
    LibraryService: lib,
    SettingsService: settings,
    FilesService: {
      Pick: async () => ["/in/a.mp4"],
      Stat: async (p: string[]) => p.map((path) => ({ path, name: path, sizeBytes: 10, exists: true, isDir: false, kind: "video" })),
    },
  };
});

import { sampleModule } from "@/blocks/outside-options/fixture";
import { ErrorCode, JobStatus } from "@/lib/api";
import { getToolView } from "@/lib/toolActions";
import { useDeps } from "@/state/deps";
import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import "@/tools"; // registers the view fallback
import OutsideToolView from "./OutsideToolView";
import { MAX_TABLE_ROWS, nextSort, parseOutsideResult, sortRows } from "./result";
import { ResultsTable, VIEW_ROWS } from "./ResultsTable";

const RESULT = {
  summary: "3 highlights from 2 recordings",
  vars: { clips: "3" },
  table: {
    columns: [
      { id: "score", label: "Score", type: "number" },
      { id: "kind", label: "Kind" },
      { id: "clip", label: "Clip", type: "file" },
    ],
    rows: [
      { score: 9.5, kind: "kill", clip: "/out/clip-b.mp4" },
      { score: 10, kind: "ace", clip: "/out/clip-a.mp4" },
      { score: 2, kind: "smoke", clip: "" },
    ],
  },
};

function job(over: Record<string, unknown> = {}) {
  return {
    id: "j1",
    moduleId: "ext-sample",
    title: "Sample",
    status: JobStatus.JobDone,
    progress: 1,
    message: "",
    inputs: ["/in/a.mp4"],
    optionsJson: "{}",
    errorCode: ErrorCode.$zero,
    error: "",
    errorHint: "",
    pipelineRunId: "",
    pipelineStepId: "",
    attempt: 1,
    cancelRequested: false,
    createdAt: 1,
    startedAt: 1,
    finishedAt: 2,
    outputs: [
      { id: "o1", jobId: "j1", moduleId: "ext-sample", path: "/out/clip-a.mp4", name: "clip-a.mp4", kind: "video", sizeBytes: 5, createdAt: 2, tags: null, missing: false },
      { id: "o2", jobId: "j1", moduleId: "ext-sample", path: "/out/clip-b.mp4", name: "clip-b.mp4", kind: "video", sizeBytes: 5, createdAt: 2, tags: null, missing: false },
    ],
    resultJson: JSON.stringify(RESULT),
    ...over,
  };
}

function setup(over: Parameters<typeof sampleModule>[0] = {}) {
  useModules.getState().setAll([sampleModule(over)]);
}

beforeEach(() => {
  for (const f of [...Object.values(svc), ...Object.values(lib), ...Object.values(settings)]) f.mockClear();
  useJobs.setState({ byId: {} });
  useDeps.getState().setAll([]);
  setup();
});

async function addFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Add files…" }));
  return screen.findByRole("button", { name: /^Run/ });
}

describe("result helpers", () => {
  it("parses a result defensively", () => {
    expect(parseOutsideResult("")).toBeNull();
    expect(parseOutsideResult("nope")).toBeNull();
    expect(parseOutsideResult("{}")).toBeNull();
    const r = parseOutsideResult(JSON.stringify({ summary: "s", vars: { a: "1", b: 2 }, outputs: [{ path: "/x", role: "clip" }, { nope: 1 }], table: { columns: [{ id: "a" }, { nope: 1 }], rows: [{ a: 1 }, 7] } }));
    expect(r?.summary).toBe("s");
    expect(r?.vars).toEqual({ a: "1" });
    expect(r?.outputs).toEqual([{ path: "/x", role: "clip" }]);
    expect(r?.table?.columns).toEqual([{ id: "a", label: "a", type: "text" }]);
    expect(r?.table?.rows).toEqual([{ a: 1 }]);
  });

  it("caps the table at Go's limits", () => {
    const rows = Array.from({ length: MAX_TABLE_ROWS + 10 }, (_, i) => ({ a: i }));
    expect(parseOutsideResult(JSON.stringify({ table: { columns: [{ id: "a" }], rows } }))?.table?.rows).toHaveLength(MAX_TABLE_ROWS);
  });

  it("sorts numbers as numbers, text naturally, empties last, and cycles asc/desc/off", () => {
    const cols = [
      { id: "n", label: "N", type: "number" as const },
      { id: "t", label: "T", type: "text" as const },
    ];
    const rows = [
      { n: 10, t: "b10" },
      { n: 9, t: "b9" },
      { n: null, t: "" },
      { n: 100, t: "a" },
    ];
    expect(sortRows(rows, cols, { column: "n", dir: "asc" }).map((r) => r.n)).toEqual([9, 10, 100, null]);
    expect(sortRows(rows, cols, { column: "n", dir: "desc" }).map((r) => r.n)).toEqual([100, 10, 9, null]);
    expect(sortRows(rows, cols, { column: "t", dir: "asc" }).map((r) => r.t)).toEqual(["a", "b9", "b10", ""]);
    expect(sortRows(rows, cols, null)).toEqual(rows);
    const a = nextSort(null, "n");
    expect(a).toEqual({ column: "n", dir: "asc" });
    expect(nextSort(a, "n")).toEqual({ column: "n", dir: "desc" });
    expect(nextSort(nextSort(a, "n"), "n")).toBeNull();
  });
});

describe("ResultsTable", () => {
  it("windows a 5,000-row table", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ n: i }));
    render(<ResultsTable table={{ columns: [{ id: "n", label: "N", type: "number" }], rows }} files={new Map()} label="Big" />);
    const rendered = screen.getAllByRole("row").length;
    expect(rendered).toBeGreaterThan(VIEW_ROWS);
    expect(rendered).toBeLessThan(40);
    expect(screen.getByRole("table", { name: "Big" }).getAttribute("aria-rowcount")).toBe("5001");
    expect(screen.getByText("5,000 rows")).toBeTruthy();
  });
});

describe("OutsideToolView", () => {
  it("checks the tool on open and shows the primary option inline, the rest behind Advanced", async () => {
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    await waitFor(() => expect(svc.Check).toHaveBeenCalledWith("sample"));
    expect(screen.getByLabelText("Videos at once")).toBeTruthy();
    expect(screen.queryByLabelText("Note")).toBeNull();
    const row = screen.getByRole("button", { name: /Advanced/ });
    expect(row.textContent).toContain("Defaults");
    await user.click(row);
    expect(await screen.findByLabelText("Note")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Burned in" })).toBeTruthy();
  });

  it("runs with the options as option id -> value", async () => {
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    await user.click(await screen.findByRole("button", { name: /Advanced/ }));
    await user.click(await screen.findByRole("radio", { name: "Burned in" }));
    const run = await addFile(user);
    await waitFor(() => expect((run as HTMLButtonElement).disabled).toBe(false));
    await user.click(run);
    await waitFor(() => expect(svc.Enqueue).toHaveBeenCalledWith("sample", ["/in/a.mp4"], { workers: 1, subtitles: "burn", moments: true, note: "", quality: "b" }));
  });

  it("explains a tool that isn't set up and offers its folder and a re-check", async () => {
    setup({ status: "not-set-up", message: "Sample isn't set up", hint: "Run setup.bat in the Sample folder" });
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    expect((await screen.findAllByText("Sample isn't set up")).length).toBeGreaterThan(0);
    expect(screen.getByText("Run setup.bat in the Sample folder")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open Sample folder" }));
    expect(svc.OpenFolder).toHaveBeenCalledWith("sample");
    svc.Check.mockClear();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(svc.Check).toHaveBeenCalledWith("sample");
    // Run stays disabled, with the reason.
    await user.click(screen.getByRole("button", { name: "Add files…" }));
    const run = await screen.findByRole("button", { name: /^Run/ });
    expect(run.getAttribute("aria-disabled") === "true" || (run as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends a tool waiting for approval to Settings", async () => {
    setup({ status: "needs-approval" });
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    expect((await screen.findAllByText("Sample's command changed or isn't approved yet")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Approve in Settings" }));
    expect(useUI.getState().view).toBe("settings");
  });

  it("shows the summary, a sortable table with file cells, and the files made", async () => {
    useJobs.getState().upsert(job() as never);
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    expect(await screen.findByText("3 highlights from 2 recordings")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Sample results" });
    const order = () =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((r) => within(r).getAllByRole("cell")[1]?.textContent);
    expect(order()).toEqual(["kill", "ace", "smoke"]);
    await user.click(within(table).getByRole("columnheader", { name: /Score/ }));
    expect(order()).toEqual(["smoke", "kill", "ace"]);
    await user.click(within(table).getByRole("columnheader", { name: /Score/ }));
    expect(order()).toEqual(["ace", "kill", "smoke"]);
    // The file cell shows the name and reveals the registered output.
    expect(within(table).getAllByText("clip-a.mp4").length).toBeGreaterThan(0);
    await user.click(within(table).getByRole("button", { name: /clip-a\.mp4/ }));
    expect(lib.Reveal).toHaveBeenCalledWith("o1");
    // The files themselves: rows with Reveal / Open / Save a copy.
    const files = screen.getByLabelText("Files made");
    expect(within(files).getByText("clip-b.mp4")).toBeTruthy();
    expect(within(files).getAllByRole("button", { name: "Save a copy…" }).length).toBe(2);
  });

  it("opens a file cell by double-click", async () => {
    useJobs.getState().upsert(job() as never);
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    const table = await screen.findByRole("table", { name: "Sample results" });
    await user.dblClick(within(table).getAllByText("clip-b.mp4")[0] as HTMLElement);
    expect(lib.Open).toHaveBeenCalledWith("o2");
  });

  it("launch tools have no Run: the primary action opens the program with the files", async () => {
    setup({ kind: "launch", options: [] });
    const user = userEvent.setup();
    render(<OutsideToolView moduleId="ext-sample" />);
    const headerOpen = await screen.findByRole("button", { name: "Open Sample" });
    expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Add files…" }));
    const withFile = await screen.findByRole("button", { name: /^Open Sample with 1 file/ });
    await waitFor(() => expect((withFile as HTMLButtonElement).disabled).toBe(false));
    await user.click(withFile);
    await waitFor(() => expect(svc.Launch).toHaveBeenCalledWith("sample", ["/in/a.mp4"]));
    expect(svc.Enqueue).not.toHaveBeenCalled();
    await user.click(headerOpen);
    expect(svc.Launch).toHaveBeenCalledTimes(2);
  });

  it("says so when the tool is gone", () => {
    useModules.getState().setAll([]);
    render(<OutsideToolView moduleId="ext-sample" />);
    expect(screen.getByText("This tool isn't available.")).toBeTruthy();
  });
});

describe("getToolView", () => {
  it("falls back to the outside view for ext-* ids only", () => {
    expect(getToolView("ext-anything")).toBeDefined();
    expect(getToolView("ext-chaos")).toBe(getToolView("ext-other"));
    expect(getToolView("not-a-tool")).toBeUndefined();
    expect(getToolView("converter")).toBeDefined();
  });
});
