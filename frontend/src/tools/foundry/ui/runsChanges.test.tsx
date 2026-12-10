import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const listeners = new Map<string, Set<(d: unknown) => void>>();
  const svc = { Runs: vi.fn(), Changes: vi.fn(), RevealRepoFile: vi.fn(async (_p: string, _r: string) => undefined), OpenRepoFile: vi.fn(async (_p: string, _r: string) => undefined) };
  const files = { SaveText: vi.fn(async (_n: string, _t: string) => "C:/out/F-1.patch") };
  const lib = { RevealPath: vi.fn(async (_p: string) => undefined) };
  const clip = { CopyText: vi.fn(async (_t: string) => undefined) };
  return { listeners, svc, files, lib, clip };
});

vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (d: unknown) => void) => {
    let s = h.listeners.get(name);
    if (!s) h.listeners.set(name, (s = new Set()));
    s.add(cb);
    return () => s.delete(cb);
  },
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: h.svc, FilesService: h.files, LibraryService: h.lib, ClipboardService: h.clip };
});

import type { FoundryItem, FoundryRunRecord } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { useRunSelection } from "@/foundry/term/selection";
import { ChangesTab } from "./ChangesTab";
import { RunsTab } from "./RunsTab";

const emit = (name: string, data: unknown) => act(() => void h.listeners.get(name)?.forEach((cb) => cb(data)));
const zero = { usd: 0, planUsd: 0, apiUsd: 0, inTokens: 0, outTokens: 0, cacheRead: 0, cacheWrite: 0, wallMs: 0, runs: 0 };

function mkRun(p: Partial<Omit<FoundryRunRecord, "kind">> & { id: string; kind?: string }): FoundryRunRecord {
  return { itemId: "F-1", projectId: "p", kind: "build", model: "claude-sonnet-5-5", effort: "medium", mode: "acceptEdits", session: "s", billing: "plan", status: "ok", activity: "", cost: zero, turns: 0, exitCode: 0, error: "", result: "", transcript: "", startedAt: 1_000, endedAt: 2_000, playbook: "", problem: null, ...p } as unknown as FoundryRunRecord;
}

beforeEach(() => {
  h.listeners.clear();
  h.svc.Runs.mockReset();
  h.svc.Changes.mockReset();
  useRunSelection.setState({ byItem: {}, views: {}, sessions: {} });
  useFoundry.setState({ tab: "runs" });
});

describe("RunsTab", () => {
  const item = { id: "F-1", projectId: "p", commits: [], touched: [], cost: { ...zero, usd: 1.5, planUsd: 1.5, inTokens: 2_000, outTokens: 3_000, cacheRead: 38_000, cacheWrite: 0, wallMs: 125_000 } } as unknown as FoundryItem;

  it("shows tokens, cache share, cost, time and the problem of each run, and the item's total", async () => {
    h.svc.Runs.mockResolvedValue([
      mkRun({ id: "r1", kind: "spec", model: "claude-opus-5-5", effort: "high", startedAt: 1_000, cost: { ...zero, usd: 0.4, planUsd: 0.4, inTokens: 1_000, outTokens: 500, cacheRead: 9_000, cacheWrite: 0, wallMs: 4_000 }, turns: 3 }),
      mkRun({ id: "r2", kind: "build", status: "failed", startedAt: 5_000, billing: "api", cost: { ...zero, usd: 1.1, apiUsd: 1.1, inTokens: 1_000, outTokens: 2_500, cacheRead: 29_000, cacheWrite: 0, wallMs: 121_000 }, error: "Tests failed", turns: 12 }),
    ]);
    render(<RunsTab item={item} />);
    const rows = await screen.findAllByRole("row");
    // header, two runs (newest first), total
    expect(rows).toHaveLength(4);
    const build = within(rows[1]!);
    expect(build.getByText("Build")).toBeTruthy();
    expect(build.getByText("Failed")).toBeTruthy();
    expect(build.getByText("api")).toBeTruthy();
    expect(build.getByText("2 min")).toBeTruthy();
    expect(build.getByText("1.0k")).toBeTruthy(); // in tokens
    expect(build.getByText("2.5k")).toBeTruthy(); // out tokens
    expect(build.getByText("97%")).toBeTruthy(); // 29000 / 30000
    expect(build.getByText("$1.10")).toBeTruthy();
    expect(build.getByText("Tests failed")).toBeTruthy();
    expect(build.getByText("12")).toBeTruthy();
    expect(build.getByText("$1.10").getAttribute("title")).toContain("API $1.10");
    const spec = within(rows[2]!);
    expect(spec.getByText("Spec")).toBeTruthy();
    expect(spec.getByText("90%")).toBeTruthy(); // 9000 / 10000
    const total = within(rows[3]!);
    expect(total.getByText(/Total · 2 runs/)).toBeTruthy();
    expect(total.getByText("$1.50")).toBeTruthy();
    expect(total.getByText("95%")).toBeTruthy(); // 38000 / 40000
    expect(total.getByText("2 min")).toBeTruthy();
  });

  it("selects the run and switches to the Terminal tab on click; the transcript button opens the transcript", async () => {
    h.svc.Runs.mockResolvedValue([mkRun({ id: "r1" }), mkRun({ id: "r2", startedAt: 9_000 })]);
    render(<RunsTab item={item} />);
    const rows = await screen.findAllByRole("row");
    fireEvent.click(rows[2]!); // r1 (older)
    expect(useRunSelection.getState().byItem["F-1"]).toBe("r1");
    expect(useFoundry.getState().tab).toBe("terminal");

    useFoundry.setState({ tab: "runs" });
    fireEvent.click(within((await screen.findAllByRole("row"))[1]!).getByRole("button", { name: "Open transcript" }));
    expect(useRunSelection.getState().byItem["F-1"]).toBe("r2");
    expect(useRunSelection.getState().views["F-1"]).toBe("transcript");
    expect(useFoundry.getState().tab).toBe("terminal");
  });

  it("updates when a foundry:run event arrives for the item", async () => {
    h.svc.Runs.mockResolvedValue([mkRun({ id: "r1", status: "running" })]);
    render(<RunsTab item={item} />);
    await screen.findByText("Running");
    emit("foundry:run", mkRun({ id: "r1", status: "ok", turns: 7 }));
    await screen.findByText("Done");
    emit("foundry:run", mkRun({ id: "elsewhere", itemId: "F-2", kind: "fix" }));
    expect(screen.queryByText("Fix")).toBeNull();
  });

  it("says so when there are no runs", async () => {
    h.svc.Runs.mockResolvedValue(null);
    render(<RunsTab item={item} />);
    expect(await screen.findByText("No runs yet")).toBeTruthy();
  });
});

describe("ChangesTab", () => {
  const item = { id: "F-1", projectId: "p", stage: "your-check", updatedAt: 1, commits: ["abc"], touched: ["calc.py"], cost: zero } as unknown as FoundryItem;
  const patch = ["diff --git a/calc.py b/calc.py", "--- a/calc.py", "+++ b/calc.py", "@@ -1,2 +1,4 @@", " def add(a, b):", "     return a + b", "+", "+def sub(a, b):", ""].join("\n");

  function change() {
    return {
      branch: "main",
      repo: "C:/repos/calc",
      commits: [{ sha: "abcdef1234567890", subject: "F-1: add subtract", when: 1_700_000_000_000, files: ["calc.py"] }],
      files: [
        { path: "calc.py", status: "modified", patch, binary: false, committed: true },
        { path: "assets/logo.png", status: "added", patch: "", binary: true, committed: false },
      ],
    };
  }

  it("lists the repo, branch, commits and files, and renders the diff", async () => {
    h.svc.Changes.mockResolvedValue(change());
    render(<ChangesTab item={item} />);
    expect(await screen.findByText("calc")).toBeTruthy();
    expect(screen.getByText("main")).toBeTruthy();
    expect(screen.getByText("abcdef1")).toBeTruthy();
    expect(screen.getByText("F-1: add subtract")).toBeTruthy();
    expect(screen.getByText("uncommitted")).toBeTruthy();
    expect(screen.getByText("binary")).toBeTruthy();
    const lines = screen.getAllByTestId("diff-line");
    expect(lines.map((l) => l.getAttribute("data-kind"))).toEqual(["ctx", "ctx", "add", "add"]);
    expect(screen.getAllByTestId("diff-hunk")).toHaveLength(1);
  });

  it("says a binary file has no text diff", async () => {
    h.svc.Changes.mockResolvedValue(change());
    render(<ChangesTab item={item} />);
    fireEvent.click(await screen.findByTitle("assets/logo.png"));
    expect(await screen.findByText(/Binary file/)).toBeTruthy();
  });

  it("saves the whole change as a .patch and reveals or opens a file through Foundry", async () => {
    h.svc.Changes.mockResolvedValue(change());
    render(<ChangesTab item={item} />);
    await screen.findByText("calc");
    fireEvent.click(screen.getAllByRole("button", { name: "Save as…" })[0]!);
    await waitFor(() => expect(h.files.SaveText).toHaveBeenCalledWith("F-1.patch", patch + ""));

    fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
    await waitFor(() => expect(h.svc.RevealRepoFile).toHaveBeenCalledWith(item.projectId, "calc.py"));
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(h.svc.OpenRepoFile).toHaveBeenCalledWith(item.projectId, "calc.py"));
  });

  it("windows a long diff", async () => {
    const body = Array.from({ length: 5000 }, (_, i) => `+line ${i}`);
    const long = ["@@ -0,0 +1,5000 @@", ...body, ""].join("\n");
    h.svc.Changes.mockResolvedValue({ ...change(), files: [{ path: "big.txt", status: "added", patch: long, binary: false, committed: true }] });
    render(<ChangesTab item={item} />);
    await waitFor(() => expect(screen.getAllByTestId("diff-line").length).toBeGreaterThan(0));
    expect(screen.getAllByTestId("diff-line").length).toBeLessThan(100);
  });

  it("explains an empty change", async () => {
    h.svc.Changes.mockResolvedValue({ branch: "main", repo: "C:/repos/calc", commits: null, files: null });
    render(<ChangesTab item={item} />);
    expect(await screen.findByText("Nothing has changed yet")).toBeTruthy();
  });
});
