import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PipelinesService: { Cancel: async () => undefined, Retry: async () => undefined, CleanUp: async () => 0, Remove: async () => undefined, List: async () => [], Runs: async () => [], Catalog: async () => [], Templates: async () => [] },
    FilesService: { ImageThumb: async () => "" },
    LibraryService: { OpenLibraryFolder: async () => undefined, Open: async () => undefined, Reveal: async () => undefined, RevealPath: async () => undefined },
    ModulesService: { Match: async () => ({ matches: [], unmatched: [] }) },
  };
});

import { CellStatus } from "@/lib/api";
import { AppWindowContext, MutableWindowHandle, type AppWindowInfo } from "@/desktop/window/context";
import { useJobs } from "@/state/jobs";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { stepRunCounts } from "../graphModel";
import { cell, item, run } from "../RunGridFixtures";
import { RunsPanel } from "../RunsPanel";
import { CATALOG, entry, pipeline, step } from "../testFixtures";
import { useRunModeStore } from "../RunGraphMode";
import { allocateParticles, ledState, lightActive, MAX_PARTICLES, wireBrightness } from "./ledModel";
import { LightWire } from "./LightWire";

const counts = (o: Partial<ReturnType<typeof stepRunCounts>>) => ({ ...stepRunCounts([], "x"), ...o });

describe("ledState", () => {
  it.each([
    [{}, "idle"],
    [{ pending: 2 }, "queued"],
    [{ waiting: 1 }, "queued"],
    [{ running: 1, pending: 1 }, "running"],
    [{ needsYou: 1, running: 1 }, "you"],
    [{ done: 3 }, "done"],
    [{ done: 2, failed: 1 }, "failed"],
    [{ failed: 1, needsYou: 1 }, "failed"],
  ] as const)("%j is %s", (c, want) => {
    expect(ledState(counts(c))).toBe(want);
  });
});

describe("allocateParticles", () => {
  it("never draws more than 200 in total and keeps every busy wire visible", () => {
    const wires = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}`, transit: 500 }));
    const out = allocateParticles(wires);
    const total = [...out.values()].reduce((a, w) => a + w.count, 0);
    expect(total).toBeLessThanOrEqual(MAX_PARTICLES);
    expect([...out.values()].every((w) => w.count >= 1 && w.dense)).toBe(true);
  });

  it("draws one per item while there is room, and flags a denser stream beyond that", () => {
    const out = allocateParticles([
      { id: "a", transit: 3 },
      { id: "b", transit: 0 },
      { id: "c", transit: 100 },
    ]);
    expect(out.get("a")).toEqual({ count: 3, dense: false });
    expect(out.get("b")).toEqual({ count: 0, dense: false });
    expect(out.get("c")?.dense).toBe(true);
  });

  it("still respects the cap with more busy wires than the cap", () => {
    const out = allocateParticles(Array.from({ length: 300 }, (_, i) => ({ id: `w${i}`, transit: 5 })));
    expect([...out.values()].reduce((a, w) => a + w.count, 0)).toBeLessThanOrEqual(MAX_PARTICLES);
  });
});

describe("light on and off", () => {
  it("moves only while the window is visible and the page is shown", () => {
    expect(lightActive(undefined, false)).toBe(true);
    expect(lightActive(true, false)).toBe(true);
    expect(lightActive(false, false)).toBe(false);
    expect(lightActive(true, true)).toBe(false);
  });

  it("brightens with throughput", () => {
    expect(wireBrightness(0, 10)).toBe(0.5);
    expect(wireBrightness(5, 10)).toBeCloseTo(0.75);
    expect(wireBrightness(20, 10)).toBe(1);
  });

  it("a wire flows only while light moves", () => {
    const { container, rerender } = render(
      <svg>
        <LightWire d="M0 0 L10 10" type="files" state="flow" active />
      </svg>,
    );
    expect(container.querySelector(".forge-flow")).not.toBeNull();
    rerender(
      <svg>
        <LightWire d="M0 0 L10 10" type="files" state="flow" active={false} />
      </svg>,
    );
    expect(container.querySelector(".forge-flow")).toBeNull();
    rerender(
      <svg>
        <LightWire d="M0 0 L10 10" type="files" state="idle" active />
      </svg>,
    );
    expect(container.querySelector("[data-flow]")).toBeNull();
  });
});

const steps = [step("s1", "stems"), step("s2", "trimmer", { from: "s1" })];

function runOf(n: number) {
  return run("r1", {
    name: "Busy run",
    steps,
    items: Array.from({ length: n }, (_, i) => item(i, `f${i}.mp3`, [cell("s1", CellStatus.CellDone), cell("s2", CellStatus.CellRunning)])),
  });
}

function show(r: ReturnType<typeof run>, info?: Partial<AppWindowInfo>) {
  usePipelines.setState({ runs: {}, selectedRunId: null, runFilter: "", tab: "runs" });
  usePipelines.getState().setRuns([r]);
  const handle = new MutableWindowHandle({ id: "", app: "pipelines" as never, focused: true, visible: true, resizing: false, mode: "normal" as never, minimized: false, size: { w: 800, h: 600 }, root: null, ...info });
  return render(
    <AppWindowContext.Provider value={handle}>
      <RunsPanel />
    </AppWindowContext.Provider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  useRunModeStore.setState({ mode: null });
  useJobs.setState({ byId: {}, logs: {}, logsLoaded: {} });
  usePipelines.setState({ entries: [entry(pipeline("p1", steps, { name: "Stems" }))], catalog: CATALOG });
  useUI.setState({ trayOpen: false, expandedLogJobId: null, handoff: null, view: "pipelines" });
});

afterEach(cleanup);

describe("a run as light", () => {
  it("lights the LEDs from the cells and flows light through the wire into a working step", () => {
    const { container } = show(runOf(3));
    const stems = screen.getByRole("group", { name: "Stem Splitter node" });
    expect(within(stems).getByTestId("led").getAttribute("data-led")).toBe("done");
    const trim = screen.getByRole("group", { name: "Video Trimmer node" });
    expect(within(trim).getByTestId("led").getAttribute("data-led")).toBe("running");
    expect(container.querySelector('[data-wire-state="flow"][data-wire-flow="on"]')).not.toBeNull();
    expect(container.querySelector(".forge-flow")).not.toBeNull();
    expect(container.querySelector('[data-particles="3"]')).not.toBeNull();
    expect(container.querySelector("[data-wire-count]")?.textContent).toBe("3 →");
  });

  it("draws at most 200 particles however many items travel", () => {
    const { container } = show(runOf(500));
    const n = Number(container.querySelector("[data-particles]")?.getAttribute("data-particles"));
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(MAX_PARTICLES);
    expect(container.querySelectorAll("[data-stream] > span").length).toBeLessThanOrEqual(MAX_PARTICLES);
  });

  it("stops all animation while the window can't be seen", () => {
    const { container } = show(runOf(3), { visible: false });
    expect(container.querySelector('[data-particles="0"]')).not.toBeNull();
    expect(container.querySelector(".forge-flow")).toBeNull();
    expect(container.querySelector('[data-wire-flow="on"]')).toBeNull();
  });

  it("describes itself in text for screen readers", () => {
    show(runOf(2));
    expect(screen.getByTestId("run-summary").textContent).toMatch(/Busy run\. Step 1, stems: 2 done\. Step 2, trimmer: 2 running\./);
  });
});
