import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ retry: vi.fn(), mine: vi.fn(), skip: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/events", () => ({ on: () => () => undefined }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PipelinesService: {
      RetryStep: (...a: unknown[]) => h.retry(...a),
      DoItMyself: (...a: unknown[]) => h.mine(...a),
      SkipStep: (...a: unknown[]) => h.skip(...a),
      StopItem: (...a: unknown[]) => h.stop(...a),
      List: async () => [],
      Runs: async () => [],
      Catalog: async () => [],
      Templates: async () => [],
    },
  };
});

import { Category, CellStatus, ModuleStatus, RunStatus, WaitKind, type Descriptor } from "@/lib/api";
import { useModules } from "@/state/modules";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { NeedsYouPanel } from "./NeedsYouPanel";
import { PipelinesTabs } from "./PipelinesTabs";
import { cell, file, item, run } from "./RunGridFixtures";
import { step } from "./testFixtures";

function mod(id: string, name: string): Descriptor {
  return {
    id, name, tagline: "", description: "", icon: "box", category: Category.$zero, status: ModuleStatus.StatusReady,
    accepts: { extensions: [".jpg"], urls: false, any: false }, requires: null, recommends: null, outputSubdir: "", order: 1, hidden: false, jobLess: false, maxInputs: 0, base: "", parts: null,
  };
}

const pictures = Array.from({ length: 1284 }, (_, i) => file(`/lib/Sheet/DSC${String(i).padStart(5, "0")}.jpg`));

function problemRun() {
  return run("r1", {
    name: "contact sheet 1",
    status: RunStatus.RunWaiting,
    needsYou: 1,
    steps: [step("s1", "sheet-split"), step("s2", "unwatermark"), step("s3", "picks")],
    items: [
      item(0, "Contact_Sheet.pdf", [
        cell("s1", CellStatus.CellDone),
        cell("s2", CellStatus.CellWaiting, { wait: WaitKind.WaitProblem, error: "Couldn't isolate a logo; paint over it instead", inputs: pictures }),
        cell("s3", CellStatus.CellPending),
      ]),
    ],
  });
}

function picksRun() {
  return run("r2", {
    name: "proofs",
    status: RunStatus.RunWaiting,
    needsYou: 1,
    createdAt: 5,
    steps: [step("s1", "picks")],
    items: [item(0, "a.pdf", [cell("s1", CellStatus.CellWaiting, { wait: WaitKind.WaitYou, message: "Pick 20 in Picks", errorHint: "Open Picks, choose, then press Done" })])],
  });
}

beforeEach(() => {
  for (const f of [h.retry, h.mine, h.skip, h.stop]) f.mockResolvedValue(undefined);
  useModules.getState().setAll([mod("sheet-split", "Contact Sheet Splitter"), mod("unwatermark", "Watermark Remover"), mod("picks", "Picks")]);
  usePipelines.setState({ runs: {}, tab: "needs" });
  useUI.setState({ view: "pipelines", handoff: null });
});
afterEach(cleanup);

describe("Needs you", () => {
  it("says when nothing is waiting", () => {
    render(<NeedsYouPanel />);
    expect(screen.getByText("Nothing needs you")).toBeTruthy();
  });

  it("holds a step that hit a problem, with the tool's words and what you can do", async () => {
    usePipelines.getState().setRuns([problemRun()]);
    render(<NeedsYouPanel />);
    const card = screen.getByRole("region", { name: "contact sheet 1 · Contact_Sheet.pdf" });
    expect(within(card).getByRole("alert").textContent).toContain("Couldn't isolate a logo; paint over it instead");
    // 1,284 pictures: only the first few are listed.
    expect(within(card).getAllByText(/^DSC\d+\.jpg$/)).toHaveLength(8);
    expect(within(card).getByRole("button", { name: "Show all 1,284 files" })).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(h.retry).toHaveBeenCalledWith("r1", 0, "s2");

    fireEvent.click(within(card).getByRole("button", { name: "Do it myself in Watermark Remover" }));
    expect(h.mine).toHaveBeenCalledWith("r1", 0, "s2");
    await waitFor(() => expect(useUI.getState().handoff?.moduleId).toBe("unwatermark"));
    expect(useUI.getState().handoff?.inputs).toHaveLength(1284);

    fireEvent.click(within(card).getByRole("button", { name: "Skip step" }));
    expect(h.skip).toHaveBeenCalledWith("r1", 0, "s2");
    fireEvent.click(within(card).getByRole("button", { name: "Stop this file" }));
    expect(h.stop).toHaveBeenCalledWith("r1", 0);
  });

  it("lists a tool waiting on you and counts everything on the tab", () => {
    usePipelines.getState().setRuns([problemRun(), picksRun()]);
    render(
      <>
        <PipelinesTabs />
        <NeedsYouPanel />
      </>,
    );
    expect(screen.getByRole("radio", { name: "Needs you (2)" })).toBeTruthy();
    const card = screen.getByRole("region", { name: "proofs · a.pdf" });
    expect(within(card).getByText("Pick 20 in Picks")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Open Picks" }));
    expect(useUI.getState().view).toBe("picks");
  });
});
