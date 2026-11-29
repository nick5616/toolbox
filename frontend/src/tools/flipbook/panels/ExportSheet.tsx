/**
 * The Export sheet (Phase 22 SPEC §1.8, §6): format, range, scale, pad, loops
 * and sound, with the result's size and length predicted before anything runs.
 * Formats that need FFmpeg (MP4, and a GIF with photos) say so in one banner
 * with an install button; everything else works without it. The result is the
 * job's outputs as `LastExport` rows (Reveal, Open, Save a copy…, Send to).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components";
import { LastExport } from "@/editor/export/LastExport";
import { DepsService, FlipbookService, JobsService, JobStatus, type FlipExportOptions } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { isOk, useDeps } from "@/state/deps";
import { isActive, useJob, useJobs } from "@/state/jobs";
import { useFfmpegJob } from "@/tools/_kit/DepsGate";
import { useFlipDoc } from "../sound/docAccess";
import { Button, Slider } from "../ui";
import { DEFAULT_CHOICE, FORMATS, autoScale, needsFFmpeg, predict, problem, rangeOf, type ExportChoice, type ExportFormat } from "./exportPlan";
import styles from "./ExportSheet.module.css";

export interface ExportSheetProps {
  projectId: string;
  onClose(): void;
}

const SCALES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const PADS: ReadonlyArray<{ v: ExportChoice["pad"]; label: string }> = [
  { v: "", label: "Don't pad" },
  { v: "16:9", label: "16:9 (wide)" },
  { v: "9:16", label: "9:16 (tall)" },
  { v: "1:1", label: "1:1 (square)" },
];

/** The options as the service takes them (only what the format uses). */
export function toOptions(c: ExportChoice): FlipExportOptions {
  const mp4 = c.format === "mp4";
  return { format: c.format, from: c.from, to: c.to, scale: c.scale, pad: mp4 ? c.pad : "", loops: mp4 ? Math.max(1, Math.min(20, c.loops)) : 1, sound: mp4 ? c.sound : false, name: c.name.trim() };
}

/** The "Needs FFmpeg (Media pack)" banner, with its install button. Hidden once FFmpeg is there. */
function FfmpegGate({ why }: { why: string }) {
  const job = useFfmpegJob();
  const [queuing, setQueuing] = useState(false);
  const busy = queuing || !!job;
  const install = async () => {
    setQueuing(true);
    try {
      useJobs.getState().upsert(await DepsService.InstallFFmpeg());
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setQueuing(false);
    }
  };
  return (
    <div className={styles.gate} role="status" data-testid="ffmpeg-gate">
      <div className={styles.gateText}>
        <strong>Needs FFmpeg (Media pack)</strong>
        <span>{busy && job?.message ? job.message : why}</span>
      </div>
      <Button icon="download" variant="primary" tip="Download FFmpeg, the program that writes video; it runs only on this computer" disabled={busy} reason="Installing…" onClick={() => void install()}>
        Install FFmpeg
      </Button>
    </div>
  );
}

/** True while FFmpeg is known to be missing (before the deps list loads it's unknown, so false). */
function useFfmpegMissing(): boolean {
  const d = useDeps((s) => s.byId["ffmpeg"]);
  const loaded = useDeps((s) => s.list.length > 0);
  return loaded && !isOk(d);
}

export function ExportSheet({ projectId, onClose }: ExportSheetProps) {
  const { doc, currentFrame } = useFlipDoc();
  const [choice, setChoice] = useState<ExportChoice>(DEFAULT_CHOICE);
  const [projectName, setProjectName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [jobId, setJobId] = useState("");
  const job = useJob(jobId);
  const ffmissing = useFfmpegMissing();
  const panel = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<ExportChoice>) => setChoice((c) => ({ ...c, ...patch }));

  useEffect(() => {
    let live = true;
    FlipbookService.Projects()
      .then((list) => {
        const p = (list ?? []).find((x) => x.id === projectId);
        if (live && p) setProjectName(p.name);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId]);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("input[type=radio]:checked")?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const plan = useMemo(() => (doc ? predict(doc, choice) : null), [doc, choice]);
  if (!doc || !plan) return null;

  const n = doc.frames.length;
  const { first, last } = rangeOf(doc, choice);
  const needsFF = needsFFmpeg(doc, choice);
  const blocked = needsFF && ffmissing;
  const bad = problem(doc, choice);
  const reason = bad || (blocked ? "Install FFmpeg first" : "");
  const active = job ? isActive(job) : false;
  const mp4 = choice.format === "mp4";
  const photos = doc.frames.slice(first, last + 1).some((f) => Boolean(f.photo));
  const hasSound = doc.cues.length > 0 || !!doc.music;
  const gateWhy = choice.format === "mp4" ? "Videos are made with FFmpeg." : "A GIF with photos is made with FFmpeg. Drawings alone need nothing.";
  const autoLabel = `Auto (×${autoScale(choice.format, doc.width, doc.height)})`;

  const submit = async () => {
    setSubmitting(true);
    try {
      const started = await FlipbookService.Export(projectId, toOptions(choice));
      useJobs.getState().upsert(started);
      setJobId(started.id);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setSubmitting(false);
    }
  };

  const num = (v: string, lo: number, hi: number, d: number): number => {
    const x = Math.round(Number(v));
    return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d;
  };

  return (
    <div className={styles.scrim} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className={styles.sheet} role="dialog" aria-label="Export" aria-modal="true" data-testid="export-sheet">
        <div className={styles.head}>
          <h2 className={styles.title}>Export</h2>
          <Button icon="x" variant="ghost" tip="Close the export sheet" kbd="Esc" onClick={onClose} />
        </div>

        <div className={styles.formats} role="radiogroup" aria-label="Format">
          {FORMATS.map((f) => (
            <label key={f.id} className={`${styles.format} ${choice.format === f.id ? styles.formatOn : ""}`} data-tip={f.hint}>
              <input type="radio" name="flip-export-format" value={f.id} checked={choice.format === f.id} onChange={() => set({ format: f.id as ExportFormat })} />
              <span>{f.label}</span>
            </label>
          ))}
        </div>

        {needsFF && ffmissing ? <FfmpegGate why={gateWhy} /> : null}

        {choice.format !== "flipbook" ? (
          <div className={styles.grid}>
            <fieldset className={styles.group}>
              <legend>Frames</legend>
              <div className={styles.inline}>
                <label className={styles.field}>
                  <span>From</span>
                  <input type="number" min={1} max={n} value={first + 1} onChange={(e) => set({ from: num(e.target.value, 1, n, 1) - 1, to: choice.to >= 0 ? Math.max(choice.to, num(e.target.value, 1, n, 1) - 1) : -1 })} />
                </label>
                <label className={styles.field}>
                  <span>To</span>
                  <input type="number" min={first + 1} max={n} value={last + 1} onChange={(e) => set({ to: num(e.target.value, first + 1, n, n) - 1 })} />
                </label>
                <Button tip="Export every frame" disabled={choice.from === 0 && choice.to === -1} onClick={() => set({ from: 0, to: -1 })}>
                  All {n}
                </Button>
                <Button tip="Export from the current frame to the end" disabled={choice.from === currentFrame && choice.to === -1} onClick={() => set({ from: currentFrame, to: -1 })}>
                  From frame {currentFrame + 1}
                </Button>
              </div>
            </fieldset>

            <label className={styles.field}>
              <span>Scale</span>
              <select value={choice.scale} onChange={(e) => set({ scale: Number(e.target.value) })}>
                {SCALES.map((s) => (
                  <option key={s} value={s}>
                    {s === 0 ? autoLabel : `×${s}`}
                  </option>
                ))}
              </select>
            </label>

            {mp4 ? (
              <>
                <label className={styles.field}>
                  <span>Pad to</span>
                  <select value={choice.pad} onChange={(e) => set({ pad: e.target.value as ExportChoice["pad"] })}>
                    {PADS.map((p) => (
                      <option key={p.v} value={p.v}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={styles.field}>
                  <Slider label="Loops" value={choice.loops} min={1} max={20} step={1} format={(v) => `×${v}`} tip="Play the animation this many times in the video" onChange={(v) => set({ loops: v })} />
                </div>
                <div className={styles.field}>
                  <Button pressed={choice.sound} tip={hasSound ? "Mix the cues and the music into the video" : "Add sounds or music to hear them in the video"} onClick={() => set({ sound: !choice.sound })}>
                    Sound {choice.sound ? "on" : "off"}
                  </Button>
                  {!hasSound ? <span className={styles.dim}>No sounds yet</span> : null}
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <p className={styles.dim}>Everything in one file: drawings, photos, sounds and music. Open it in Toolbox on any computer.</p>
        )}

        <label className={styles.field}>
          <span>File name</span>
          <input type="text" value={choice.name} placeholder={projectName || "The flipbook's name"} onChange={(e) => set({ name: e.target.value })} />
        </label>

        <div className={styles.predict} aria-live="polite" data-testid="export-predict">
          {plan.text}
          {choice.format === "gif" && photos ? <span className={styles.dim}> · photos use a shared palette</span> : null}
        </div>

        <div className={styles.actions}>
          <span className={styles.dim}>Goes to Flipbooks in your library</span>
          <Button variant="primary" icon="film" tip="Make the file" kbd="Enter" disabled={reason !== "" || active || submitting} reason={active ? "Exporting…" : reason} onClick={() => void submit()}>
            {active ? "Exporting…" : "Export"}
          </Button>
        </div>

        {job ? (
          <div className={styles.result} data-testid="export-result">
            {active ? (
              <div className={styles.progress}>
                <progress max={1} value={Math.max(0, job.progress)} aria-label="Export progress" />
                <span className={styles.dim}>{job.message || "Exporting…"}</span>
                <Button tip="Stop this export" onClick={() => void JobsService.Cancel(job.id)}>
                  Cancel
                </Button>
              </div>
            ) : null}
            {job.status === JobStatus.JobFailed ? (
              <p className={styles.fail} role="alert">
                {job.error || "The export didn't finish."} {job.errorHint}
              </p>
            ) : null}
            {job.status === JobStatus.JobCancelled ? <p className={styles.dim}>Export cancelled.</p> : null}
            {job.status === JobStatus.JobDone
              ? job.outputs.map((o) => <LastExport key={o.id} path={o.path} outputId={o.id} missing={o.missing} moduleId="flipbook" label="Exported" name={o.name} note="in Flipbooks" icon="film" />)
              : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

