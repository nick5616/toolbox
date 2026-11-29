import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  estimate: vi.fn(),
  fromMask: vi.fn(),
  save: vi.fn(),
  enqueue: vi.fn(),
  preview: vi.fn(),
  watermarks: vi.fn(),
  fillReady: vi.fn(),
  openTool: vi.fn(),
  openLibrary: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/lib/openTool", () => ({ openTool: (...a: unknown[]) => h.openTool(...a) }));
vi.mock("@/lib/openLibrary", () => ({ openLibrary: (...a: unknown[]) => h.openLibrary(...a) }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    UnwatermarkService: {
      Defaults: async () => ({}),
      Estimate: (...a: unknown[]) => h.estimate(...a),
      EstimateFromMask: (...a: unknown[]) => h.fromMask(...a),
      SaveWatermark: (...a: unknown[]) => h.save(...a),
      Enqueue: (...a: unknown[]) => h.enqueue(...a),
      Preview: (...a: unknown[]) => h.preview(...a),
      Watermarks: () => h.watermarks(),
      FillReady: () => h.fillReady(),
      RenameWatermark: async () => undefined,
      DeleteWatermark: async () => undefined,
    },
    JobsService: { Cancel: (...a: unknown[]) => h.cancel(...a) },
    FilesService: {
      Pick: async () => ["/p/a.jpg", "/p/b.jpg", "/p/c.jpg"],
      Stat: async (p: string[]) => p.map((path) => ({ path, name: path, sizeBytes: 10, exists: true, isDir: false, kind: "image" })),
      ImageSize: async () => ({ w: 2000, h: 1000 }),
      ImageThumb: async () => "data:image/jpeg;base64,AAAA",
    },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
    LibraryService: { Reveal: async () => undefined, Open: async () => undefined, RevealPath: async () => undefined, SaveCopy: async () => "" },
  };
});

import { JobStatus, UnwatermarkMethod, type Job, type UnwatermarkEstimateResult, type Watermark, WatermarkAnchor, WatermarkScaleRule } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { DEFAULT_UNWATERMARK_STEP, parseUnwatermarkStep, unwatermarkSteps } from "@/pipelines/steps/proofsUnwatermark";
import UnwatermarkView from "./UnwatermarkView";
import { StrokeHistory, drawStrokes, exportMaskPNG, maskIsEmpty } from "./mask";
import { DEFAULT_REMOVE_OPTIONS, boxToPixels, maskExportSize, parseEstimate, parseRemoveResult, qualityWord, sanitizeRemoveOptions, scoreText, spreadSamples } from "./options";

const wm = (over: Record<string, unknown> = {}): Watermark => ({
  id: "",
  name: "",
  refW: 2000,
  refH: 1000,
  box: { x: 1500, y: 800, w: 400, h: 120 },
  anchor: WatermarkAnchor.AnchorBottomRight,
  scale: WatermarkScaleRule.ScaleWithWidth,
  solid: 0.85,
  samples: 3,
  quality: 0.82,
  fromMask: false,
  createdAt: 0,
  logo: "data:image/png;base64,QUJD",
  ...(over as Partial<Watermark>),
});

function estimateResult(over: Partial<UnwatermarkEstimateResult> = {}): UnwatermarkEstimateResult {
  return { tempId: "t1", watermark: wm(), found: true, aligned: 3, sampled: 3, sample: "/p/a.jpg", sampleBox: { x: 1500, y: 800, w: 400, h: 120 }, message: "", ...over } as UnwatermarkEstimateResult;
}

describe("remover options", () => {
  it("defaults match Go", () => {
    expect(DEFAULT_REMOVE_OPTIONS).toMatchObject({ method: "auto", strength: 1, cleanEdges: true, solid: 0, needsLook: 0.6, learn: false });
  });

  it("sanitises and never remembers the logo", () => {
    const o = sanitizeRemoveOptions({ watermark: { id: "abc", tempId: "x" }, method: "nope", strength: 9, cleanEdges: false, needsLook: -1, learn: true, batchName: "b" });
    expect(o).toMatchObject({ method: "auto", strength: 1.2, cleanEdges: false, needsLook: 0, learn: false, batchName: "" });
    expect(o.watermark).toEqual({ id: "", tempId: "" });
    expect(sanitizeRemoveOptions(null)).toEqual(DEFAULT_REMOVE_OPTIONS);
  });

  it("says how sure the estimate is in words", () => {
    expect(qualityWord(0.9, true)).toBe("Clear");
    expect(qualityWord(0.5, true)).toBe("Faint");
    expect(qualityWord(0.9, false)).toBe("Not found");
    expect(qualityWord(0.2, true)).toBe("Not found");
    expect(scoreText(0.874)).toBe("87% clean");
    expect(scoreText(0)).toBe("");
  });

  it("spreads the samples across the batch", () => {
    expect(spreadSamples([1, 2, 3])).toEqual([1, 2, 3]);
    const s = spreadSamples(Array.from({ length: 100 }, (_, i) => i));
    expect(s).toHaveLength(6);
    expect(s[0]).toBe(0);
    expect(s[5]).toBe(99);
  });

  it("converts a drawn box to the picture's pixels", () => {
    expect(boxToPixels(0.75, 0.8, 0.95, 0.92, 2000, 1000)).toEqual({ x: 1500, y: 800, w: 400, h: 120 });
    expect(boxToPixels(0.95, 0.92, 0.75, 0.8, 2000, 1000)).toEqual({ x: 1500, y: 800, w: 400, h: 120 });
    expect(boxToPixels(-1, -1, 2, 2, 100, 50)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it("parses job results safely", () => {
    expect(parseEstimate("nope")).toBeNull();
    expect(parseEstimate(JSON.stringify(estimateResult()))?.tempId).toBe("t1");
    expect(parseRemoveResult("nope")).toBeNull();
    expect(parseRemoveResult('{"folder":"/o","files":[{"input":"/i.jpg","output":"/o/i.jpg","score":0.9},{"x":1}],"needsLook":["/o/i.jpg",3]}')).toEqual({
      folder: "/o",
      files: [{ input: "/i.jpg", output: "/o/i.jpg", score: 0.9 }],
      needsLook: ["/o/i.jpg"],
      warning: "",
    });
  });
});

describe("mask painter", () => {
  it("exports the picture's size, capped at 8192 px", () => {
    expect(maskExportSize(2000, 1000)).toEqual({ w: 2000, h: 1000 });
    expect(maskExportSize(16384, 8192)).toEqual({ w: 8192, h: 4096 });
    expect(maskExportSize(4000, 12000)).toEqual({ w: 2731, h: 8192 });
  });

  it("draws white strokes at the export size and dots for a single point", () => {
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, k: string) => (...a: unknown[]) => calls.push(`${k}:${a.join(",")}`),
        set: (_t, k: string, v: unknown) => {
          calls.push(`${k}=${String(v)}`);
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    drawStrokes(ctx, [{ size: 0.1, points: [{ x: 0.5, y: 0.5 }] }, { size: 0.02, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }], 1000, 500, "#fff");
    expect(calls).toContain("arc:500,250,50,0," + Math.PI * 2);
    expect(calls).toContain("lineTo:1000,500");
    expect(calls).toContain("lineWidth=20");
  });

  it("returns nothing when there is no canvas to draw on", () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(exportMaskPNG([{ size: 0.1, points: [{ x: 0.1, y: 0.1 }] }], 100, 50)).toBe("");
    spy.mockRestore();
  });

  it("keeps strokes with undo and redo", () => {
    const h2 = new StrokeHistory();
    expect(maskIsEmpty(h2.strokes)).toBe(true);
    h2.push({ size: 0.1, points: [{ x: 0, y: 0 }] });
    h2.push({ size: 0.1, points: [{ x: 1, y: 1 }] });
    expect(h2.strokes).toHaveLength(2);
    h2.undo();
    expect(h2.strokes).toHaveLength(1);
    expect(h2.canRedo).toBe(true);
    h2.redo();
    expect(h2.strokes).toHaveLength(2);
    h2.clear();
    expect(h2.canUndo).toBe(false);
  });
});

describe("remover step", () => {
  it("sanitises over the defaults and never throws", () => {
    expect(parseUnwatermarkStep("{}")).toEqual(DEFAULT_UNWATERMARK_STEP);
    expect(() => parseUnwatermarkStep("not json")).not.toThrow();
    expect(parseUnwatermarkStep('{"watermark":"abc123","method":"fill","strength":5,"needsLook":2,"cleanEdges":false}')).toEqual({
      watermark: "abc123",
      method: UnwatermarkMethod.MethodFill,
      strength: 1.2,
      cleanEdges: false,
      needsLook: 1,
    });
    expect(parseUnwatermarkStep('{"watermark":"  ","method":"x"}')).toMatchObject({ watermark: "learn", method: "auto" });
    expect(unwatermarkSteps.map((s) => s.type)).toEqual(["unwatermark"]);
  });
});

describe("UnwatermarkView", () => {
  beforeEach(() => {
    h.estimate.mockReset().mockResolvedValue({ id: "e1", moduleId: "unwatermark-estimate", status: JobStatus.JobQueued, inputs: ["/p/a.jpg"] });
    h.fromMask.mockReset().mockResolvedValue(estimateResult({ tempId: "t2", watermark: wm({ fromMask: true }) }));
    h.save.mockReset().mockResolvedValue(wm({ id: "abcd1234abcd1234", name: "Studio proofs" }));
    h.enqueue.mockReset().mockResolvedValue([{ id: "r1" }]);
    h.preview.mockReset().mockResolvedValue({ before: "data:image/jpeg;base64,AAAA", after: "data:image/jpeg;base64,BBBB", score: 0.91, found: true, box: { x: 0, y: 0, w: 1, h: 1 } });
    h.watermarks.mockReset().mockResolvedValue([]);
    h.fillReady.mockReset().mockResolvedValue(true);
    h.openTool.mockReset();
    h.openLibrary.mockReset();
    useJobs.setState({ byId: {} });
    useModules.setState({
      byId: { unwatermark: { id: "unwatermark", name: "Watermark Remover", tagline: "t", accepts: { extensions: [".jpg", ".png"] }, maxInputs: 5000, requires: [] } },
    } as never);
  });

  async function addFiles() {
    const user = userEvent.setup();
    render(<UnwatermarkView moduleId="unwatermark" />);
    await user.click((await screen.findAllByRole("button", { name: /add files/i }))[0]!);
    await screen.findByLabelText("Input files");
    return user;
  }

  function finishEstimate(result: UnwatermarkEstimateResult) {
    act(() => {
      useJobs.getState().upsert({ id: "e1", moduleId: "unwatermark-estimate", status: JobStatus.JobDone, inputs: [], outputs: [], resultJson: JSON.stringify(result), message: "" } as unknown as Job);
    });
  }

  it("says what it does and that credits are kept", async () => {
    render(<UnwatermarkView moduleId="unwatermark" />);
    expect(await screen.findAllByText("Removes a visible mark. Credits in the file's metadata are kept.")).not.toHaveLength(0);
    expect(screen.getByRole("radio", { name: "1 Find the logo" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "2 Remove" }).getAttribute("aria-disabled") ?? (screen.getByRole("radio", { name: "2 Remove" }) as HTMLInputElement).disabled).toBeTruthy();
  });

  it("finds the logo, shows it with its quality and box", async () => {
    const user = await addFiles();
    await user.click(screen.getByRole("button", { name: /^Find the logo/ }));
    await waitFor(() => expect(h.estimate).toHaveBeenCalledWith(["/p/a.jpg", "/p/b.jpg", "/p/c.jpg"], { hint: { x: 0, y: 0, w: 0, h: 0 }, hintPath: "" }));
    finishEstimate(estimateResult());
    expect(await screen.findByLabelText("The logo found")).toBeTruthy();
    expect(within(screen.getByLabelText("The logo found")).getByText("Clear")).toBeTruthy();
    expect(screen.getByAltText("The logo, isolated")).toBeTruthy();
    expect(screen.getByText("Found in 3 of 3 pictures. More pictures give a cleaner logo")).toBeTruthy();
    expect(screen.getByTestId("logo-box")).toBeTruthy();
  });

  it("calls a weak estimate 'Not found' and offers painting", async () => {
    const user = await addFiles();
    await user.click(screen.getByRole("button", { name: /^Find the logo/ }));
    await waitFor(() => expect(h.estimate).toHaveBeenCalled());
    finishEstimate(estimateResult({ found: false, message: "Couldn't isolate a logo; paint over it instead", watermark: wm({ quality: 0.2 }) }));
    expect(await screen.findByText("Not found")).toBeTruthy();
    expect(screen.getByText("Couldn't isolate a logo; paint over it instead")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Paint over it" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use this logo" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("saves the logo under a name", async () => {
    const user = await addFiles();
    await user.click(screen.getByRole("button", { name: /^Find the logo/ }));
    await waitFor(() => expect(h.estimate).toHaveBeenCalled());
    finishEstimate(estimateResult());
    await user.click(await screen.findByRole("button", { name: "Save logo…" }));
    await user.type(screen.getByLabelText("Logo name"), "Studio proofs");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledWith("t1", "Studio proofs"));
    expect(await screen.findByRole("button", { name: "Saved: Studio proofs" })).toBeTruthy();
  });

  it("removes the logo from every picture with the chosen settings", async () => {
    const user = await addFiles();
    await user.click(screen.getByRole("button", { name: /^Find the logo/ }));
    await waitFor(() => expect(h.estimate).toHaveBeenCalled());
    finishEstimate(estimateResult());
    await user.click(await screen.findByRole("button", { name: "Use this logo" }));
    await user.click(screen.getByRole("radio", { name: "Fill only" }));
    expect(await screen.findByRole("button", { name: /^Remove from 3 pictures/ })).toBeTruthy();
    await waitFor(() => expect(h.preview).toHaveBeenCalled(), { timeout: 3000 });
    expect(h.preview.mock.calls.at(-1)?.[1]).toMatchObject({ method: "fill", watermark: { id: "", tempId: "t1" } });
    await user.click(screen.getByRole("button", { name: /^Remove from 3 pictures/ }));
    await waitFor(() => expect(h.enqueue).toHaveBeenCalledTimes(1));
    expect(h.enqueue.mock.calls[0]![0]).toEqual(["/p/a.jpg", "/p/b.jpg", "/p/c.jpg"]);
    expect(h.enqueue.mock.calls[0]![1]).toMatchObject({ method: "fill", strength: 1, cleanEdges: true, watermark: { id: "", tempId: "t1" }, learn: false });
  });

  it("says when solid parts can only be un-blended", async () => {
    h.fillReady.mockResolvedValue(false);
    const user = await addFiles();
    await user.click(screen.getByRole("button", { name: /^Find the logo/ }));
    await waitFor(() => expect(h.estimate).toHaveBeenCalled());
    finishEstimate(estimateResult());
    await user.click(await screen.findByRole("button", { name: "Use this logo" }));
    expect(await screen.findByText(/Install the Image pack to fill them/)).toBeTruthy();
    // Not a gate: the run button is still there.
    expect(screen.getByRole("button", { name: /^Remove from 3 pictures/ })).toBeTruthy();
  });

  it("lists results with clean scores and a 'Need a look' group that opens Object Eraser", async () => {
    act(() => {
      useJobs.getState().upsert({
        id: "r9",
        moduleId: "unwatermark",
        status: JobStatus.JobDone,
        inputs: ["/p/a.jpg", "/p/b.jpg"],
        outputs: [
          { id: "o1", path: "/lib/Unwatermarked/Batch/a.jpg", name: "a.jpg" },
          { id: "o2", path: "/lib/Unwatermarked/Batch/b.jpg", name: "b.jpg" },
        ],
        resultJson: JSON.stringify({
          folder: "/lib/Unwatermarked/Batch",
          files: [
            { input: "/p/a.jpg", output: "/lib/Unwatermarked/Batch/a.jpg", score: 0.93, found: true, filled: false, error: "" },
            { input: "/p/b.jpg", output: "/lib/Unwatermarked/Batch/b.jpg", score: 0.41, found: true, filled: true, error: "" },
          ],
          needsLook: ["/lib/Unwatermarked/Batch/b.jpg"],
          warning: "",
        }),
        message: "",
      } as unknown as Job);
    });
    const user = userEvent.setup();
    render(<UnwatermarkView moduleId="unwatermark" />);
    expect(await screen.findByText("93% clean")).toBeTruthy();
    expect(screen.getByText("41% clean · filled")).toBeTruthy();
    const group = screen.getByRole("group", { name: "Need a look" });
    expect(group.textContent).toContain("b.jpg");
    await user.click(screen.getByRole("button", { name: "Fix in Object Eraser" }));
    expect(h.openTool).toHaveBeenCalledWith("object-eraser", ["/lib/Unwatermarked/Batch/b.jpg"]);
    await user.click(screen.getByRole("button", { name: "Show all in Library" }));
    expect(h.openLibrary).toHaveBeenCalledWith({ moduleId: "unwatermark" });
  });

  it("lists the saved logos in a click-in", async () => {
    h.watermarks.mockResolvedValue([wm({ id: "aaaa", name: "Studio proofs" })]);
    render(<UnwatermarkView moduleId="unwatermark" />);
    expect(await screen.findByText("1 saved")).toBeTruthy();
  });
});
