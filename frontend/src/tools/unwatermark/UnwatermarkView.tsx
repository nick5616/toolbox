import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, ClickIn, SegmentedControl, Section, Select, Spinner, toast } from "@/components";
import {
  FilesService,
  JobStatus,
  JobsService,
  UnwatermarkService,
  type UnwatermarkEstimateResult,
  type UnwatermarkOptions,
  type UnwatermarkResult,
  type Watermark,
  type WatermarkRef,
} from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useEmbed } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { openLibrary } from "@/lib/openLibrary";
import { openTool } from "@/lib/openTool";
import { useJobs } from "@/state/jobs";
import { FileToolLayout, ResultRow, runLabel, useFileInputs, useModuleOptions } from "@/tools/_kit";
import { EmptyLine } from "@/tools/_kit/EmptyLine";
import { submitJobs } from "@/tools/_kit/enqueue";
import { basename } from "@/tools/_kit/image/common";
import { useToolJobs } from "@/tools/_kit/session";
import type { ToolViewProps } from "../index";
import { LogoCard } from "./LogoCard";
import { LogoStage, type StageTool } from "./LogoStage";
import { RemoveStep } from "./RemoveStep";
import { SavedLogos } from "./SavedLogos";
import { exportMaskPNG, type MaskStroke } from "./mask";
import { DEFAULT_REMOVE_OPTIONS, boxToPixels, hasLogo, parseEstimate, parseRemoveResult, sanitizeRemoveOptions, scoreText } from "./options";
import styles from "./UnwatermarkView.module.css";

const NO_LOGO: WatermarkRef = { id: "", tempId: "" };
const ZERO_RECT = { x: 0, y: 0, w: 0, h: 0 };
const MAX_ROWS = 30;
const EMPTY_LINE = "Removes a visible mark. Credits in the file's metadata are kept.";

interface LogoChoice {
  ref: WatermarkRef;
  name: string;
  preview: string;
}

type Step = "1" | "2";

export default function UnwatermarkView({ moduleId }: ToolViewProps) {
  const embed = useEmbed();
  const embedded = embed !== null;
  const inputs = useFileInputs(moduleId);
  const [opts, setOpts] = useModuleOptions(moduleId, DEFAULT_REMOVE_OPTIONS, sanitizeRemoveOptions);
  const [step, setStep] = useState<Step>("1");
  const [logo, setLogo] = useState<LogoChoice | null>(null);
  const [est, setEst] = useState<UnwatermarkEstimateResult | null>(null);
  const [savedName, setSavedName] = useState("");
  const [estJobId, setEstJobId] = useState("");
  const [estError, setEstError] = useState("");
  const [tool, setTool] = useState<StageTool>("view");
  const [stagePick, setStagePick] = useState("");
  const [stageSrc, setStageSrc] = useState("");
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [inputErrors, setInputErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Watermark[]>([]);
  const [fillReady, setFillReady] = useState(true);
  const jobs = useToolJobs(moduleId);

  const paths = useMemo(() => inputs.files.map((f) => f.path), [inputs.files]);
  const n = paths.length;

  useCommands(
    embedded
      ? []
      : [
          { id: "unwatermark.pick", title: "Remove a watermark from pictures…", section: "Actions", icon: "eraser", keywords: ["logo", "proofs", "watermark"], run: () => void inputs.pick() },
          { id: "unwatermark.library", title: "Remove a watermark from pictures in Library…", section: "Actions", icon: "eraser", keywords: ["logo", "proofs", "watermark", "library"], run: () => void inputs.pickLibrary() },
        ],
    [embedded],
  );

  const refreshSaved = useCallback(() => {
    UnwatermarkService.Watermarks()
      .then((l) => setSaved(l ?? []))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refreshSaved();
    UnwatermarkService.FillReady()
      .then(setFillReady)
      .catch(() => undefined);
  }, [refreshSaved]);

  // The picture the logo is shown on: the estimate's sample, else the one picked (the first by default).
  const sampleIsData = est?.sample.startsWith("data:") === true;
  const estPath = est && est.sample !== "" && !sampleIsData ? est.sample : "";
  const samplePath = estPath || (paths.includes(stagePick) ? stagePick : (paths[0] ?? ""));
  useEffect(() => {
    if (!samplePath) {
      setStageSrc("");
      setImgSize({ w: 0, h: 0 });
      return;
    }
    let cancelled = false;
    FilesService.ImageSize(samplePath)
      .then((s) => !cancelled && setImgSize({ w: s.w, h: s.h }))
      .catch(() => undefined);
    if (!sampleIsData) {
      FilesService.ImageThumb(samplePath, 1400)
        .then((u) => !cancelled && setStageSrc(u))
        .catch((e: unknown) => !cancelled && setEstError(toAppError(e).message));
    }
    return () => {
      cancelled = true;
    };
  }, [samplePath, sampleIsData]);
  const src = sampleIsData && est ? est.sample : stageSrc;

  // Follow the estimate job to its end.
  const estJob = useJobs((s) => s.byId[estJobId]);
  const estStatus = estJob?.status;
  const estResultJson = estJob?.resultJson ?? "";
  const estMessage = estJob?.message ?? "";
  const estFailure = estJob?.error ?? "";
  useEffect(() => {
    if (!estStatus) return;
    if (estStatus === JobStatus.JobDone) {
      const r = parseEstimate(estResultJson);
      setEstJobId("");
      if (!r) {
        setEstError("The logo search finished without a result. Try again.");
        return;
      }
      setEst(r);
      setSavedName("");
      setTool("view");
      if (r.found) setLogo({ ref: { id: "", tempId: r.tempId }, name: "Logo from these pictures", preview: r.watermark.logo ?? "" });
    } else if (estStatus === JobStatus.JobFailed) {
      setEstJobId("");
      setEstError(estFailure || estMessage || "The logo search failed.");
    } else if (estStatus === JobStatus.JobCancelled) {
      setEstJobId("");
    }
  }, [estStatus, estResultJson, estFailure, estMessage]);
  const estimating = estJobId !== "" && estJob !== undefined && (estStatus === JobStatus.JobQueued || estStatus === JobStatus.JobRunning || estStatus === undefined);

  const startEstimate = async (hint?: { box: typeof ZERO_RECT; path: string }) => {
    setEstError("");
    setBusy(true);
    try {
      const job = await UnwatermarkService.Estimate(paths, { hint: hint?.box ?? ZERO_RECT, hintPath: hint?.path ?? "" });
      useJobs.getState().upsert(job);
      setEstJobId(job.id);
    } catch (e) {
      setEstError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const onBox = (x0: number, y0: number, x1: number, y1: number) => {
    setTool("view");
    const box = boxToPixels(x0, y0, x1, y1, imgSize.w, imgSize.h);
    if (box.w <= 0 || box.h <= 0) return;
    void startEstimate({ box, path: samplePath });
  };

  const onMask = async (strokes: readonly MaskStroke[]) => {
    const png = exportMaskPNG(strokes, imgSize.w, imgSize.h);
    if (png === "") {
      toast({ title: "The mask couldn't be made", tone: "danger" });
      return;
    }
    setEstError("");
    setBusy(true);
    try {
      const r = await UnwatermarkService.EstimateFromMask(samplePath, png);
      setEst(r);
      setSavedName("");
      setTool("view");
      setLogo({ ref: { id: "", tempId: r.tempId }, name: "Painted logo", preview: r.watermark.logo ?? "" });
    } catch (e) {
      setEstError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const onSave = async (name: string) => {
    if (!est) return;
    try {
      const w = await UnwatermarkService.SaveWatermark(est.tempId, name);
      setSavedName(w.name);
      setLogo({ ref: { id: w.id, tempId: "" }, name: w.name, preview: w.logo ?? est.watermark.logo ?? "" });
      refreshSaved();
      toast({ title: `Saved ${w.name}`, tone: "success" });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  const useSaved = (w: Watermark) => {
    setLogo({ ref: { id: w.id, tempId: "" }, name: w.name, preview: w.logo ?? "" });
    setStep("2");
  };
  const rename = async (id: string, name: string) => {
    try {
      await UnwatermarkService.RenameWatermark(id, name);
      setLogo((l) => (l && l.ref.id === id ? { ...l, name } : l));
      refreshSaved();
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  const remove = async (id: string) => {
    try {
      await UnwatermarkService.DeleteWatermark(id);
      setLogo((l) => (l && l.ref.id === id ? null : l));
      refreshSaved();
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  const full: UnwatermarkOptions = { ...opts, watermark: logo?.ref ?? NO_LOGO, learn: false };
  const patch = (p: Partial<UnwatermarkOptions>) => setOpts((o) => ({ ...o, ...p }));

  const onRun = async () => {
    if (step === "1") {
      await startEstimate();
      return;
    }
    setRunning(true);
    const res = await submitJobs(() => UnwatermarkService.Enqueue(paths, full), paths, ["batch", "batches"]);
    setRunning(false);
    setInputErrors(res.inputErrors);
  };

  const runs = useMemo(() => {
    const out: Array<{ job: (typeof jobs)[number]; result: UnwatermarkResult }> = [];
    for (const j of jobs) {
      if (j.status !== JobStatus.JobDone) continue;
      const result = parseRemoveResult(j.resultJson);
      if (result) out.push({ job: j, result });
    }
    return out.slice(0, 3);
  }, [jobs]);

  const stepReason = step === "1" ? (n === 1 ? "With one picture, draw a box or paint over the logo." : estimating ? "Looking for the logo…" : "") : hasLogo(full.watermark) ? "" : "Find or choose a logo first";
  const label = step === "1" ? (est ? "Find the logo again" : "Find the logo") : runLabel("Remove from", n, "picture", "pictures");
  const box = est && est.sampleBox.w > 0 && est.sampleBox.h > 0 ? est.sampleBox : null;
  const space = est && est.watermark.refW > 0 && est.watermark.refH > 0 ? { w: est.watermark.refW, h: est.watermark.refH } : imgSize;

  return (
    <FileToolLayout
      moduleId={moduleId}
      inputs={inputs}
      runLabel={label}
      onRun={onRun}
      running={running || busy || estimating}
      inputErrors={inputErrors}
      runDisabledReason={stepReason || undefined}
      moreClickIns={
        <ClickIn icon="image" title="Saved logos" summary={saved.length === 0 ? "None yet" : `${saved.length} saved`} tip="Logos you kept to reuse on another batch" width={420}>
          <div className={styles.drawer}>
            <SavedLogos logos={saved} onUse={useSaved} onRename={rename} onDelete={remove} />
          </div>
        </ClickIn>
      }
      primary={
        <div className={styles.primary}>
          <div className={styles.bar} role="group" aria-label="Steps">
            <SegmentedControl
              aria-label="Step"
              value={step}
              onChange={setStep}
              options={[
                { value: "1", label: "1 Find the logo", tip: "Show Toolbox your pictures so it can learn the logo" },
                { value: "2", label: "2 Remove", disabled: !logo, tip: logo ? "Take the logo out" : "Find or choose a logo first" },
              ]}
            />
            {logo && step === "1" && <span className={styles.logoName}>Using: {logo.name}</span>}
          </div>

          {n === 0 ? (
            <p className={styles.empty}>{EMPTY_LINE}</p>
          ) : step === "1" ? (
            <div className={styles.find}>
              {estimating && (
                <div className={styles.working} role="status">
                  <Spinner /> <span>{estMessage || "Looking at your pictures for the logo…"}</span>
                  <Button size="sm" variant="ghost" onClick={() => void JobsService.Cancel(estJobId)}>
                    Cancel
                  </Button>
                </div>
              )}
              {estError && (
                <p className={styles.error} role="alert">
                  {estError}
                </p>
              )}
              {!est && paths.length > 1 && (
                <div className={styles.pick}>
                  <span className={styles.muted}>Picture shown</span>
                  <Select aria-label="Picture shown" size="sm" value={samplePath} onChange={setStagePick} options={paths.map((p) => ({ value: p, label: basename(p) }))} />
                </div>
              )}
              {src ? (
                <LogoStage
                  src={src}
                  alt={`Sample picture ${basename(samplePath)}`}
                  space={space}
                  box={box}
                  tool={tool}
                  loading={busy || estimating}
                  onBox={onBox}
                  onMask={(s) => void onMask(s)}
                  onCancelPaint={() => setTool("view")}
                >
                  {est && tool !== "paint" && (
                    <LogoCard
                      est={est}
                      drawing={tool === "box"}
                      savedName={savedName}
                      onDraw={() => setTool((t) => (t === "box" ? "view" : "box"))}
                      onPaint={() => setTool("paint")}
                      onSave={onSave}
                      onUse={() => setStep("2")}
                    />
                  )}
                </LogoStage>
              ) : (
                <div className={styles.loading} role="status">
                  <Spinner /> Loading the picture…
                </div>
              )}
              {!est && (
                <div className={styles.tools}>
                  <span className={styles.muted}>{n === 1 ? "Draw a box or paint over the logo." : "Find the logo, or show it yourself:"}</span>
                  <Button size="sm" variant="secondary" icon="pencil" aria-pressed={tool === "box"} onClick={() => setTool((t) => (t === "box" ? "view" : "box"))} data-tip="Drag a rectangle around the logo on the picture">
                    Draw the box
                  </Button>
                  <Button size="sm" variant="secondary" icon="brush" onClick={() => setTool("paint")} data-tip="Paint over the logo on this picture">
                    Paint over it
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <RemoveStep
              paths={paths}
              opts={full}
              onChange={patch}
              logo={logo}
              fillReady={fillReady}
              onChangeLogo={() => setStep("1")}
            />
          )}
        </div>
      }
      results={
        <Section label="Results" tip="Pictures with the logo taken out">
          {runs.length === 0 ? (
            <EmptyLine title="No pictures yet." body={EMPTY_LINE} />
          ) : (
            <div className={styles.runs}>
              {runs.map(({ job, result }) => {
                const look = new Set(result.needsLook ?? []);
                const files = (result.files ?? []).filter((f) => f.output !== "");
                const failed = (result.files ?? []).filter((f) => f.error !== "");
                const outputFor = (p: string) => job.outputs.find((o) => o.path === p);
                const row = (f: (typeof files)[number], needs: boolean) => {
                  const o = outputFor(f.output);
                  const meta = [scoreText(f.score), f.filled ? "filled" : "", f.found ? "" : "logo not found"].filter((s) => s !== "").join(" · ");
                  return (
                    <ResultRow
                      key={f.output}
                      path={f.output}
                      icon="image"
                      outputId={o?.id}
                      missing={o?.missing}
                      name={basename(f.output)}
                      meta={meta}
                      moduleId={moduleId}
                      extra={
                        needs ? (
                          <Button size="sm" variant="secondary" icon="eraser" data-tip="Open this picture in Object Eraser to paint out what is left" onClick={() => void openTool("object-eraser", [f.output])}>
                            Fix in Object Eraser
                          </Button>
                        ) : undefined
                      }
                    />
                  );
                };
                const needLook = files.filter((f) => look.has(f.output));
                const clean = files.filter((f) => !look.has(f.output));
                return (
                  <div key={job.id} className={styles.run}>
                    <ResultRow path={result.folder} icon="folder-open" name={basename(result.folder)} meta={`${files.length} ${files.length === 1 ? "picture" : "pictures"} · in Unwatermarked`} at={job.finishedAt} moduleId={moduleId} />
                    {result.warning && (
                      <p className={styles.warn} role="status">
                        {result.warning}
                      </p>
                    )}
                    {needLook.length > 0 && (
                      <div className={styles.group} role="group" aria-label="Need a look">
                        <h4 className={styles.groupTitle} data-tip="The logo may not be completely gone from these">
                          Need a look ({needLook.length})
                        </h4>
                        {needLook.slice(0, MAX_ROWS).map((f) => row(f, true))}
                      </div>
                    )}
                    {clean.slice(0, MAX_ROWS).map((f) => row(f, false))}
                    {clean.length > MAX_ROWS && <p className={styles.more}>and {clean.length - MAX_ROWS} more in the folder</p>}
                    {failed.length > 0 && (
                      <p className={styles.error} role="alert">
                        Some pictures couldn't be processed: {failed.slice(0, 3).map((f) => `${basename(f.input)}: ${f.error}`).join("; ")}
                      </p>
                    )}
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
