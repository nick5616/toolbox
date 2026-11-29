import { useEffect, useMemo, useState } from "react";
import { Button, SegmentedControl, Section, Select, Slider, Stepper, Switch } from "@/components";
import { SheetNameMode, SheetSplitMode, SheetSplitService, JobStatus, type SheetRect, type SheetSplitOptions, type Job } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useEmbed } from "@/lib/embed";
import { openLibrary } from "@/lib/openLibrary";
import { FileToolLayout, ResultRow, useFileInputs, useModuleOptions } from "@/tools/_kit";
import { EmptyLine } from "@/tools/_kit/EmptyLine";
import { submitJobs } from "@/tools/_kit/enqueue";
import { basename } from "@/tools/_kit/image/common";
import { useToolJobs } from "@/tools/_kit/session";
import type { ToolViewProps } from "../index";
import { GridEditor } from "./GridEditor";
import { PagePreview } from "./PagePreview";
import { PageStrip } from "./PageStrip";
import { PatternField } from "./PatternField";
import {
  ALL_PAGES,
  DEFAULT_SPLIT_OPTIONS,
  FORMAT_OPTIONS,
  MODE_OPTIONS,
  NAME_OPTIONS,
  addCellBox,
  advancedSummary,
  chipLabel,
  countAfterEdits,
  detectKey,
  gridBoxes,
  hasAnyEdits,
  pageEdits,
  pageSize,
  parseSplitResult,
  patternProblem,
  planSummary,
  plural,
  sanitizeSplitOptions,
  setCellBox,
  shownCells,
  stem,
  toggleExclude,
  withPageEdits,
  type BaseCell,
  type Edits,
  type ShownCell,
} from "./options";
import { useSheetPlan } from "./useSheetPlan";
import styles from "./SheetSplitView.module.css";

const SHOWN_PICTURES = 4;

export default function SheetSplitView({ moduleId }: ToolViewProps) {
  const embed = useEmbed();
  const embedded = embed !== null;
  const inputs = useFileInputs(moduleId);
  const [opts, setOpts] = useModuleOptions(moduleId, DEFAULT_SPLIT_OPTIONS, sanitizeSplitOptions);
  const [edits, setEdits] = useState<Edits | null>(null);
  const [selected, setSelected] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [running, setRunning] = useState(false);
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});
  const jobs = useToolJobs(moduleId);

  const paths = useMemo(() => inputs.files.map((f) => f.path), [inputs.files]);
  const path = paths.includes(selected) ? selected : (paths[0] ?? "");
  const set = (patch: Partial<SheetSplitOptions>) => setOpts((o) => ({ ...o, ...patch }));

  useCommands(
    embedded
      ? []
      : [
          { id: "sheetsplit.pick", title: "Split a contact sheet…", section: "Actions", icon: "scissors", keywords: ["contact sheet", "proofs", "pictures", "pdf"], run: () => void inputs.pick() },
          { id: "sheetsplit.library", title: "Split a contact sheet from Library…", section: "Actions", icon: "scissors", keywords: ["contact sheet", "proofs", "library"], run: () => void inputs.pickLibrary() },
        ],
    [embedded],
  );

  // The boxes found depend on these settings; edits refer to those boxes, so they go with them.
  const key = detectKey(opts);
  useEffect(() => setEdits(null), [key, path]);
  useEffect(() => setPageNo(1), [path]);

  const plan = useSheetPlan(path, pageNo, opts);
  const pages = plan.sheet?.pages ?? 0;
  useEffect(() => {
    if (pages > 0 && pageNo > pages) setPageNo(pages);
  }, [pages, pageNo]);

  const grid = opts.mode === SheetSplitMode.ModeGrid;
  const size = pageSize(plan.page);
  const base: BaseCell[] = useMemo(() => {
    if (!plan.page) return [];
    if (grid) return gridBoxes(opts.grid, size.w, size.h).map((c) => ({ n: c.n, row: c.row, col: c.col, box: c.box, caption: "" }));
    return (plan.page.cells ?? []).map((c) => ({ n: c.n, row: c.row, col: c.col, box: c.box, caption: c.caption }));
  }, [plan.page, grid, opts.grid, size.w, size.h]);
  const list = pageEdits(edits, pageNo);
  const cells = useMemo(() => shownCells(base, list), [base, list]);
  const pageMode = plan.page?.mode;
  const editable = grid || pageMode === SheetSplitMode.ModeFind;

  const sheetName = stem(path);
  const label = (c: ShownCell) => chipLabel(opts, { sheet: sheetName, page: pageNo, row: c.row, col: c.col, n: c.n, caption: c.caption });

  const mutate = (next: ReturnType<typeof toggleExclude>) => setEdits(withPageEdits(edits, pageNo, next));
  const editedPages = useMemo(() => new Set(Object.keys(edits ?? {}).filter((k) => k !== ALL_PAGES).map(Number)), [edits]);

  const estimate = plan.sheet ? (grid ? opts.grid.rows * opts.grid.cols * plan.sheet.pages : plan.sheet.estimate) : 0;
  const count = plan.sheet ? countAfterEdits(estimate, plan.sheet.pages, edits) : 0;
  const problem = opts.name === SheetNameMode.NamePattern ? patternProblem(opts.pattern) : "";

  const onRun = async () => {
    setRunning(true);
    const withEdits = path !== "" && hasAnyEdits(edits);
    const run = async (): Promise<Job[] | null> => {
      if (!withEdits || paths.length === 1) return SheetSplitService.Enqueue(paths, { ...opts, edits: withEdits ? edits : null });
      // Edits belong to the sheet on screen; the others use the settings alone.
      const mine = await SheetSplitService.Enqueue([path], { ...opts, edits });
      const rest = paths.filter((p) => p !== path);
      const others = rest.length > 0 ? await SheetSplitService.Enqueue(rest, { ...opts, edits: null }) : [];
      return [...(mine ?? []), ...(others ?? [])];
    };
    const res = await submitJobs(run, paths, ["sheet", "sheets"]);
    setRunning(false);
    setInputErrors(res.inputErrors);
  };

  const runs = useMemo(() => {
    const out: Array<{ job: (typeof jobs)[number]; result: NonNullable<ReturnType<typeof parseSplitResult>> }> = [];
    for (const j of jobs) {
      if (j.status !== JobStatus.JobDone) continue;
      const result = parseSplitResult(j.resultJson);
      if (result) out.push({ job: j, result });
    }
    return out.slice(0, 5);
  }, [jobs]);

  const ownEdits = list.length > 0;
  const runLabel = count > 0 ? `Split ${plural(count, "picture", "pictures")}` : "Split pictures";

  return (
    <FileToolLayout
      moduleId={moduleId}
      inputs={inputs}
      runLabel={runLabel}
      onRun={onRun}
      running={running}
      inputErrors={inputErrors}
      runDisabledReason={problem || undefined}
      primary={
        <div className={styles.primary}>
          <div className={styles.row}>
            <span className={styles.label} data-tip="How the pictures are found on the sheet">
              Mode
            </span>
            <SegmentedControl aria-label="Mode" value={opts.mode} onChange={(mode) => set({ mode })} options={MODE_OPTIONS} />
          </div>
          <div className={styles.row}>
            <span className={styles.label} data-tip="How the saved pictures are named">
              Names
            </span>
            <SegmentedControl aria-label="Names" value={opts.name} onChange={(name) => set({ name })} options={NAME_OPTIONS} />
          </div>
          {opts.name === SheetNameMode.NamePattern && (
            <div className={styles.indent}>
              <PatternField value={opts.pattern} onChange={(pattern) => set({ pattern })} sample={{ sheet: sheetName || undefined }} />
            </div>
          )}
          {grid && <GridEditor value={opts.grid} onChange={(g) => set({ grid: g })} />}

          {path && (
            <div className={styles.stage} data-testid="sheet-stage">
              <div className={styles.head}>
                <span className={styles.summary} role="status" data-tip="What this sheet will give you with the current settings">
                  {plan.sheet ? planSummary(plan.sheet, opts, count) : plan.error ? "" : "Looking at the sheet…"}
                </span>
                {paths.length > 1 && (
                  <Select aria-label="Sheet to preview" size="sm" value={path} onChange={setSelected} options={paths.map((p) => ({ value: p, label: basename(p) }))} />
                )}
                {ownEdits && (
                  <>
                    <Button size="sm" variant="secondary" data-tip="Use the boxes you changed on this page for every page" onClick={() => setEdits({ ...(edits ?? {}), [ALL_PAGES]: list })}>
                      Use this layout for every page
                    </Button>
                    <Button size="sm" variant="ghost" icon="undo-2" data-tip="Forget your changes on this page" onClick={() => setEdits(withPageEdits(edits, pageNo, []))}>
                      Reset page
                    </Button>
                  </>
                )}
              </div>
              {plan.error && (
                <p className={styles.error} role="alert">
                  {plan.error}
                </p>
              )}
              {plan.sheet?.warning && (
                <p className={styles.warn} role="status">
                  {plan.sheet.warning}
                </p>
              )}
              {plan.page?.warning && (
                <p className={styles.warn} role="status">
                  {plan.page.warning}
                </p>
              )}
              <div className={embedded ? styles.compact : undefined}>
                <PagePreview
                  page={plan.page}
                  loading={plan.loading || plan.pageLoading}
                  error={plan.page ? "" : plan.error}
                  cells={cells}
                  layers={plan.page?.layers ?? []}
                  editable={editable}
                  label={label}
                  onToggle={(c) => mutate(toggleExclude(list, c))}
                  onResize={(c, box) => mutate(setCellBox(list, c, box))}
                  onAdd={(box: SheetRect) => mutate(addCellBox(list, box))}
                />
              </div>
              {pages > 0 && <PageStrip page={Math.min(pageNo, pages)} pages={pages} edited={editedPages} onPage={setPageNo} />}
            </div>
          )}
        </div>
      }
      advancedSummary={advancedSummary(opts)}
      advanced={
        <div className={styles.options}>
          {opts.mode !== SheetSplitMode.ModeGrid && opts.mode !== SheetSplitMode.ModePDFPictures && (
            <div className={styles.row}>
              <span className={styles.label} data-tip="Higher finds fainter picture edges (Find on page)">
                Sensitivity
              </span>
              <Slider aria-label="Sensitivity" value={opts.sensitivity} min={0} max={1} step={0.05} onChange={(sensitivity) => set({ sensitivity })} format={(v) => `${Math.round(v * 100)}%`} />
            </div>
          )}
          <div className={styles.row}>
            <span className={styles.label} data-tip="Cut this many pixels off every side of every picture (Find on page and Grid)">
              Trim borders
            </span>
            <Stepper aria-label="Trim borders" value={opts.trim} min={0} max={50} step={1} unit="px" onChange={(trim) => set({ trim })} />
          </div>
          <div className={styles.row}>
            <span className={styles.label} data-tip="The type of picture file that is saved">
              Format
            </span>
            <SegmentedControl aria-label="Format" value={opts.format} onChange={(format) => set({ format })} options={FORMAT_OPTIONS} />
          </div>
          <div className={styles.row}>
            <span className={styles.label} data-tip="How sharply PDF pages are drawn when pictures are found on the page">
              Render DPI
            </span>
            <Stepper aria-label="Render DPI" value={opts.dpi} min={72} max={600} step={25} onChange={(dpi) => set({ dpi })} />
          </div>
          <div className={styles.row}>
            <span className={styles.label} data-tip="Pictures smaller than this (short side) are skipped: logos and icons">
              Skip smaller than
            </span>
            <Stepper aria-label="Skip smaller than" value={opts.minSide} min={0} max={2000} step={8} unit="px" onChange={(minSide) => set({ minSide })} />
          </div>
          <Switch
            checked={opts.includeLayers}
            onChange={(includeLayers) => set({ includeLayers })}
            label="Include layers drawn over pictures"
            tip="Save each picture as it looks on the sheet, with a logo or mark drawn over it, instead of the embedded picture"
          />
          <Switch checked={opts.captions} onChange={(captions) => set({ captions })} label="Read captions" tip="Read the text under each picture to name it" />
          {opts.name === SheetNameMode.NameCaptions && (
            <div>
              <span className={styles.label} data-tip="Used for any picture that has no caption">
                Name when there is no caption
              </span>
              <PatternField value={opts.pattern} onChange={(pattern) => set({ pattern })} sample={{ sheet: sheetName || undefined }} aria-label="Pattern when there is no caption" />
            </div>
          )}
        </div>
      }
      results={
        <Section label="Results" tip="Folders of pictures this tool made">
          {runs.length === 0 ? (
            <EmptyLine title="No pictures yet." body="Split a sheet and its folder appears here." />
          ) : (
            <div className={styles.runs}>
              {runs.map(({ job, result }) => {
                const pics = job.outputs.filter((o) => o.path !== result.manifest && !o.path.toLowerCase().endsWith("sheet.json"));
                return (
                  <div key={job.id} className={styles.run}>
                    <ResultRow
                      path={result.folder}
                      icon="folder-open"
                      name={basename(result.folder)}
                      meta={`${plural(result.written, "picture", "pictures")} · in Contact Sheets${result.named > 0 ? ` · ${plural(result.named, "name", "names")} from captions` : ""}`}
                      at={job.finishedAt}
                      moduleId={moduleId}
                    />
                    {result.warning && (
                      <p className={styles.warn} role="status">
                        {result.warning}
                      </p>
                    )}
                    {pics.slice(0, SHOWN_PICTURES).map((o) => (
                      <ResultRow key={o.id} path={o.path} outputId={o.id} missing={o.missing} name={o.name} sizeBytes={o.sizeBytes} icon="image" moduleId={moduleId} />
                    ))}
                    {pics.length > SHOWN_PICTURES && <p className={styles.more}>and {plural(pics.length - SHOWN_PICTURES, "more picture", "more pictures")} in the folder</p>}
                  </div>
                );
              })}
              <div>
                <Button size="sm" variant="secondary" icon="history" data-tip="Open the Library showing everything this tool made" onClick={() => openLibrary({ moduleId })}>
                  Show all in Library
                </Button>
              </div>
            </div>
          )}
        </Section>
      }
    />
  );
}
