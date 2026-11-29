import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  analyze: vi.fn(),
  analyzePage: vi.fn(),
  enqueue: vi.fn(),
  openLibrary: vi.fn(),
}));

vi.mock("@/lib/openLibrary", () => ({ openLibrary: (...a: unknown[]) => h.openLibrary(...a) }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    SheetSplitService: {
      Defaults: async () => ({}),
      Analyze: (...a: unknown[]) => h.analyze(...a),
      AnalyzePage: (...a: unknown[]) => h.analyzePage(...a),
      Enqueue: (...a: unknown[]) => h.enqueue(...a),
    },
    FilesService: {
      Pick: async () => ["/p/Proofs.pdf"],
      Stat: async (p: string[]) => p.map((path) => ({ path, name: path, sizeBytes: 10, exists: true, isDir: false, kind: "document" })),
    },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
    LibraryService: { Reveal: async () => undefined, Open: async () => undefined, RevealPath: async () => undefined, SaveCopy: async () => "" },
  };
});

import {
  SheetCaptionPlace,
  SheetNameMode,
  SheetSplitMode,
  JobStatus,
  type Job,
  type SheetCellEdit,
  type SheetPagePlan,
  type SheetPlan,
} from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { parseSheetSplitStep, sheetSplitSteps, DEFAULT_SHEET_SPLIT_STEP } from "@/pipelines/steps/proofsSplit";
import SheetSplitView from "./SheetSplitView";
import { stripWindow } from "./PageStrip";
import {
  DEFAULT_SPLIT_OPTIONS,
  addCellBox,
  boxFromCorners,
  chipLabel,
  countAfterEdits,
  detectKey,
  dragBox,
  expandPattern,
  gridBoxes,
  parseSplitResult,
  patternProblem,
  planSummary,
  sanitizeSplitOptions,
  setCellBox,
  shownCells,
  toggleExclude,
  withPageEdits,
  type Edits,
} from "./options";

const R = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const ZERO = R(0, 0, 0, 0);
const cell = (n: number, box = R(10 * n, 10, 50, 60)) => ({ n, row: 1, col: n, box, caption: `TST0000${n}.ARW`, captionSource: "pdf-text", name: `TST0000${n}`, skipped: "", exact: true, pixelW: 283, pixelH: 425 });

function page(p: number, mode: string = "pdf-pictures"): SheetPagePlan {
  return { page: p, mode, unit: "pt", width: 600, height: 800, cells: [cell(1), cell(2), cell(3)], layers: [], preview: "data:image/jpeg;base64,AAAA", previewScale: 1, warning: "" } as unknown as SheetPagePlan;
}

function plan(over: Partial<SheetPlan> = {}): SheetPlan {
  return { path: "/p/Proofs.pdf", pages: 2, mode: "pdf-pictures", hasPictures: true, hasText: true, estimate: 6, exact: true, first: page(1), warning: "", ...over } as SheetPlan;
}

describe("grid maths", () => {
  it("lays cells out in reading order inside margins and gaps", () => {
    const g = { ...DEFAULT_SPLIT_OPTIONS.grid, rows: 2, cols: 3, top: 10, bottom: 10, left: 5, right: 5, gapX: 5, gapY: 10, caption: SheetCaptionPlace.CaptionNone };
    const cells = gridBoxes(g, 1000, 500);
    expect(cells).toHaveLength(6);
    expect(cells.map((c) => [c.row, c.col, c.n])).toEqual([[1, 1, 1], [1, 2, 2], [1, 3, 3], [2, 1, 4], [2, 2, 5], [2, 3, 6]]);
    // usable width 1000 - 50 - 50 - 2*50 = 800 -> 3 cells of 266.67; usable height 500 - 50 - 50 - 50 = 350 -> 2 cells of 175
    const first = cells[0]!.box;
    expect(first.x).toBeCloseTo(50);
    expect(first.y).toBeCloseTo(50);
    expect(first.w).toBeCloseTo(800 / 3);
    expect(first.h).toBeCloseTo(175);
    const last = cells[5]!.box;
    expect(last.x + last.w).toBeCloseTo(950);
    expect(last.y + last.h).toBeCloseTo(450);
  });

  it("takes the caption band out of the picture, below or above", () => {
    const base = { ...DEFAULT_SPLIT_OPTIONS.grid, rows: 1, cols: 1, top: 0, bottom: 0, left: 0, right: 0, gapX: 0, gapY: 0, captionSize: 10 };
    const below = gridBoxes({ ...base, caption: SheetCaptionPlace.CaptionBelow }, 100, 200)[0]!;
    expect(below.box).toEqual(R(0, 0, 100, 180));
    expect(below.captionBox).toEqual(R(0, 180, 100, 20));
    const above = gridBoxes({ ...base, caption: SheetCaptionPlace.CaptionAbove }, 100, 200)[0]!;
    expect(above.box).toEqual(R(0, 20, 100, 180));
    expect(above.captionBox).toEqual(R(0, 0, 100, 20));
    expect(gridBoxes({ ...base, caption: SheetCaptionPlace.CaptionNone }, 100, 200)[0]!.captionBox).toBeNull();
  });
});

describe("box dragging", () => {
  it("moves one edge or corner and keeps the box on the page and big enough", () => {
    const b = R(100, 100, 200, 100);
    expect(dragBox(b, "e", 50, 999, 600, 800)).toEqual(R(100, 100, 250, 100));
    expect(dragBox(b, "nw", 20, 10, 600, 800)).toEqual(R(120, 110, 180, 90));
    expect(dragBox(b, "s", 0, 5000, 600, 800)).toEqual(R(100, 100, 200, 700));
    expect(dragBox(b, "w", 5000, 0, 600, 800).w).toBe(8);
    expect(dragBox(b, "n", 0, -5000, 600, 800)).toEqual(R(100, 0, 200, 200));
  });

  it("draws a new box from two corners, or nothing when it is tiny", () => {
    expect(boxFromCorners(300, 200, 100, 50, 600, 800)).toEqual(R(100, 50, 200, 150));
    expect(boxFromCorners(10, 10, 12, 12, 600, 800)).toBeNull();
    expect(boxFromCorners(-50, -50, 900, 900, 600, 800)).toEqual(R(0, 0, 600, 800));
  });
});

describe("edits", () => {
  const base = [cell(1), cell(2), cell(3)].map((c) => ({ n: c.n, row: c.row, col: c.col, box: c.box, caption: c.caption }));

  it("click leaves a picture out and click again puts it back", () => {
    let list: SheetCellEdit[] = [];
    list = toggleExclude(list, shownCells(base, list)[1]!);
    expect(list).toEqual([{ n: 2, exclude: true, box: ZERO }]);
    expect(shownCells(base, list).map((c) => c.excluded)).toEqual([false, true, false]);
    list = toggleExclude(list, shownCells(base, list)[1]!);
    expect(list).toEqual([]);
  });

  it("a moved box keeps its edit when it is put back", () => {
    let list = setCellBox([], shownCells(base, [])[0]!, R(1, 2, 30, 40));
    list = toggleExclude(list, shownCells(base, list)[0]!);
    expect(list).toEqual([{ n: 1, exclude: true, box: R(1, 2, 30, 40) }]);
    list = toggleExclude(list, shownCells(base, list)[0]!);
    expect(list).toEqual([{ n: 1, exclude: false, box: R(1, 2, 30, 40) }]);
    expect(shownCells(base, list)[0]!.box).toEqual(R(1, 2, 30, 40));
  });

  it("added boxes are cells with number 0 and clicking one removes it", () => {
    let list = addCellBox([], R(5, 5, 50, 50));
    const shown = shownCells(base, list);
    expect(shown).toHaveLength(4);
    expect(shown[3]).toMatchObject({ n: 0, excluded: false });
    list = toggleExclude(list, shown[3]!);
    expect(list).toEqual([]);
  });

  it("edits go under the page number, and 'every page' is the fallback", () => {
    let edits: Edits | null = withPageEdits(null, 3, [{ n: 1, exclude: true, box: ZERO }]);
    expect(Object.keys(edits ?? {})).toEqual(["3"]);
    edits = { ...edits, "*": [{ n: 2, exclude: true, box: ZERO }] };
    // A page with an empty own list keeps overriding "*".
    expect(withPageEdits(edits, 3, [])).toEqual({ "3": [], "*": edits["*"] });
    expect(withPageEdits({ "3": [{ n: 1, exclude: true, box: ZERO }] }, 3, [])).toBeNull();
  });

  it("counts pictures after edits, including 'every page'", () => {
    expect(countAfterEdits(40, 2, null)).toBe(40);
    expect(countAfterEdits(40, 2, { "1": [{ n: 1, exclude: true, box: ZERO }] })).toBe(39);
    expect(countAfterEdits(40, 4, { "*": [{ n: 1, exclude: true, box: ZERO }, { n: 0, exclude: false, box: R(0, 0, 20, 20) }, { n: 2, exclude: true, box: ZERO }] })).toBe(36);
    // Page 2 has its own list, so "*" applies to the other 3 pages only.
    expect(countAfterEdits(40, 4, { "*": [{ n: 1, exclude: true, box: ZERO }], "2": [] })).toBe(37);
  });

  it("changing what is detected clears them, naming and format do not", () => {
    const k = detectKey(DEFAULT_SPLIT_OPTIONS);
    expect(detectKey({ ...DEFAULT_SPLIT_OPTIONS, pattern: "x", name: SheetNameMode.NamePattern })).toBe(k);
    expect(detectKey({ ...DEFAULT_SPLIT_OPTIONS, sensitivity: 0.9 })).not.toBe(k);
    expect(detectKey({ ...DEFAULT_SPLIT_OPTIONS, mode: SheetSplitMode.ModeFind })).not.toBe(k);
    const grid = { ...DEFAULT_SPLIT_OPTIONS, mode: SheetSplitMode.ModeGrid };
    expect(detectKey({ ...grid, grid: { ...grid.grid, gapX: 9 } })).toBe(detectKey(grid));
    expect(detectKey({ ...grid, grid: { ...grid.grid, rows: 5 } })).not.toBe(detectKey(grid));
  });
});

describe("naming", () => {
  const v = { sheet: "Proofs", page: 3, row: 2, col: 4, n: 58, caption: "DSC09967.ARW" };
  it("expands the pattern's tokens and leaves unknown ones alone", () => {
    expect(expandPattern("{sheet} p{page} {n}", v)).toBe("Proofs p3 58");
    expect(expandPattern("{caption}_{row}x{col}", v)).toBe("DSC09967_2x4");
    expect(expandPattern("{nope} {n}", v)).toBe("{nope} 58");
  });
  it("labels a box with the caption stem, or the pattern when names don't come from captions", () => {
    expect(chipLabel({ name: SheetNameMode.NameCaptions, pattern: "{sheet} {n}" }, v)).toBe("DSC09967");
    expect(chipLabel({ name: SheetNameMode.NameCaptions, pattern: "{sheet} {n}" }, { ...v, caption: "" })).toBe("Proofs 58");
    expect(chipLabel({ name: SheetNameMode.NamePattern, pattern: "{sheet} {n}" }, v)).toBe("Proofs 58");
  });
  it("explains a bad pattern", () => {
    expect(patternProblem("{sheet} {n}")).toBe("");
    expect(patternProblem("  ")).toMatch(/Write a pattern/);
    expect(patternProblem("{sheet} {oops}")).toMatch(/Unknown \{oops\}/);
    expect(patternProblem("a/b")).toMatch(/can't contain/);
    expect(patternProblem("{sheet} {my_var}", true)).toBe("");
  });
});

describe("sanitising and summaries", () => {
  it("keeps valid fields and never remembers edits", () => {
    const o = sanitizeSplitOptions({ mode: "grid", name: "x", sensitivity: 7, dpi: 5, minSide: -3, grid: { rows: 99, caption: "above" }, edits: { "1": [] } });
    expect(o).toMatchObject({ mode: "grid", name: "captions", sensitivity: 1, dpi: 72, minSide: 0, edits: null });
    expect(o.grid).toMatchObject({ rows: 40, cols: 4, caption: "above" });
    expect(sanitizeSplitOptions("nope")).toEqual(DEFAULT_SPLIT_OPTIONS);
  });

  it("writes the count line", () => {
    const p = plan({ pages: 81, estimate: 1284 });
    expect(planSummary(p, DEFAULT_SPLIT_OPTIONS, 1284)).toBe("1,284 pictures on 81 pages · named from captions");
    expect(planSummary({ ...p, exact: false }, DEFAULT_SPLIT_OPTIONS, 1284)).toMatch(/^about 1,284 pictures/);
    expect(planSummary(plan({ pages: 1, estimate: 1 }), { ...DEFAULT_SPLIT_OPTIONS, name: SheetNameMode.NamePattern }, 1)).toBe("1 picture on 1 page · named by pattern");
  });

  it("windows the page strip so a long sheet never renders every page", () => {
    expect(stripWindow(1, 81)).toEqual([1, 2, 3, 4, 5]);
    expect(stripWindow(40, 81)).toHaveLength(9);
    expect(stripWindow(81, 81)).toEqual([77, 78, 79, 80, 81]);
  });

  it("parses a job result safely", () => {
    expect(parseSplitResult("nope")).toBeNull();
    expect(parseSplitResult('{"folder":"/lib/Contact Sheets/Proofs","manifest":"/lib/x/sheet.json","written":20,"skipped":1,"pages":2,"named":20,"warning":""}')).toMatchObject({ folder: "/lib/Contact Sheets/Proofs", written: 20, named: 20 });
  });
});

describe("splitter step", () => {
  it("sanitises over the defaults and never throws", () => {
    expect(parseSheetSplitStep("{}")).toEqual(DEFAULT_SHEET_SPLIT_STEP);
    expect(() => parseSheetSplitStep("not json")).not.toThrow();
    const s = parseSheetSplitStep('{"mode":"bogus","dpi":9999,"pattern":"","grid":{"rows":0},"edits":{"1":[]}}');
    expect(s).toMatchObject({ mode: "auto", dpi: 600, pattern: "{sheet} p{page} {n}" });
    expect(s.grid.rows).toBe(1);
    expect(s).not.toHaveProperty("edits");
    expect(sheetSplitSteps.map((x) => x.type)).toEqual(["sheet-split"]);
  });
});

describe("SheetSplitView", () => {
  beforeEach(() => {
    h.analyze.mockReset().mockResolvedValue(plan());
    h.analyzePage.mockReset().mockImplementation(async (_p: string, n: number) => page(n));
    h.enqueue.mockReset().mockResolvedValue([{ id: "j1" }]);
    h.openLibrary.mockReset();
    useJobs.setState({ byId: {} });
    useModules.setState({
      byId: { "sheet-split": { id: "sheet-split", name: "Contact Sheet Splitter", tagline: "t", accepts: { extensions: [".pdf", ".jpg", ".png"] }, maxInputs: 50, requires: [] } },
    } as never);
  });

  async function open() {
    const user = userEvent.setup();
    render(<SheetSplitView moduleId="sheet-split" />);
    await user.click((await screen.findAllByRole("button", { name: /add files/i }))[0]!);
    await screen.findByLabelText("Input files");
    return user;
  }

  it("shows the count, a box per picture, and the page strip", async () => {
    await open();
    expect(await screen.findByText("6 pictures on 2 pages · named from captions", {}, { timeout: 3000 })).toBeTruthy();
    expect(h.analyze).toHaveBeenCalledWith("/p/Proofs.pdf", expect.objectContaining({ mode: "auto", edits: null }));
    expect(await screen.findByRole("button", { name: "TST00001: kept" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /: kept$/ })).toHaveLength(3);
    const pages = screen.getByRole("navigation", { name: "Pages" });
    expect(within(pages).getByRole("button", { name: "2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Split 6 pictures/ })).toBeTruthy();
  });

  it("clicking a box leaves it out; the split carries the edit", async () => {
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "TST00002: kept" }, { timeout: 3000 }));
    expect(screen.getByRole("button", { name: "TST00002: left out" })).toBeTruthy();
    expect(await screen.findByText("5 pictures on 2 pages · named from captions")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Split 5 pictures/ }));
    await waitFor(() => expect(h.enqueue).toHaveBeenCalledTimes(1));
    const [paths, opts] = h.enqueue.mock.calls[0] as [string[], { edits: Record<string, SheetCellEdit[]> }];
    expect(paths).toEqual(["/p/Proofs.pdf"]);
    expect(opts.edits).toEqual({ "1": [{ n: 2, exclude: true, box: ZERO }] });
  });

  it("'Use this layout for every page' stores the edit under *", async () => {
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "TST00001: kept" }, { timeout: 3000 }));
    await user.click(screen.getByRole("button", { name: "Use this layout for every page" }));
    // 6 estimated - 1 on each of the 2 pages
    expect(await screen.findByText("4 pictures on 2 pages · named from captions")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Split 4 pictures/ }));
    await waitFor(() => expect(h.enqueue).toHaveBeenCalled());
    const opts = h.enqueue.mock.calls[0]![1] as { edits: Record<string, unknown> };
    expect(Object.keys(opts.edits)).toEqual(["1", "*"]);
  });

  it("goes to another page with AnalyzePage", async () => {
    const user = await open();
    await screen.findByRole("button", { name: "TST00001: kept" }, { timeout: 3000 });
    await user.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name: "2" }));
    await waitFor(() => expect(h.analyzePage).toHaveBeenCalledWith("/p/Proofs.pdf", 2, expect.anything()));
  });

  it("shows an Analyze error inline instead of crashing", async () => {
    h.analyze.mockReset().mockRejectedValue({ message: "This PDF has no embedded pictures. Switch to Find on page." });
    await open();
    expect((await screen.findByRole("alert", {}, { timeout: 3000 })).textContent).toMatch(/no embedded pictures/);
  });

  it("Grid mode draws the grid live from the settings", async () => {
    const user = await open();
    await screen.findByRole("button", { name: "TST00001: kept" }, { timeout: 3000 });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    // 4 x 4 default grid -> 16 boxes on the page, with no new round trip for the boxes.
    await waitFor(() => expect(screen.getAllByRole("button", { name: /: kept$/ })).toHaveLength(16), { timeout: 3000 });
    const rows = screen.getByLabelText("Rows");
    fireEvent.change(rows, { target: { value: "2" } });
    fireEvent.blur(rows);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /: kept$/ })).toHaveLength(8), { timeout: 3000 });
  });

  it("lists the folder a run made with the standalone affordances", async () => {
    act(() => {
      useJobs.getState().upsert({
        id: "j9",
        moduleId: "sheet-split",
        status: JobStatus.JobDone,
        inputs: ["/p/Proofs.pdf"],
        outputs: [
          { id: "o1", path: "/lib/Contact Sheets/Proofs/TST00001.jpg", name: "TST00001.jpg", sizeBytes: 100 },
          { id: "o2", path: "/lib/Contact Sheets/Proofs/sheet.json", name: "sheet.json" },
        ],
        resultJson: '{"folder":"/lib/Contact Sheets/Proofs","manifest":"/lib/Contact Sheets/Proofs/sheet.json","written":20,"skipped":0,"pages":2,"named":20,"warning":""}',
        message: "",
      } as unknown as Job);
    });
    const user = userEvent.setup();
    render(<SheetSplitView moduleId="sheet-split" />);
    expect(await screen.findByText("Proofs")).toBeTruthy();
    expect(screen.getByText(/20 pictures · in Contact Sheets/)).toBeTruthy();
    expect(screen.getByText("TST00001.jpg")).toBeTruthy();
    expect(screen.queryByText("sheet.json")).toBeNull();
    // Reveal / Open / Save a copy are on the rows, Send to is never alone.
    expect(screen.getAllByRole("button", { name: /reveal|show in/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /save a copy/i }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Show all in Library" }));
    expect(h.openLibrary).toHaveBeenCalledWith({ moduleId: "sheet-split" });
  });
});
