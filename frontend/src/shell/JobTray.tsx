import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toAppError } from "@/lib/errors";
import { Button, Icon, IconButton, Kbd, Meter, toast, cx, type MeterStatus } from "@/components";
import { JobStatus } from "@/lib/api";
import { useShallow } from "zustand/react/shallow";
import { countJobs, isActive, useJobs, useOrderedJobs, type JobView } from "@/state/jobs";
import { useUI } from "@/state/ui";
import { FOUNDRY_MODULE_ID, useFoundryActivity } from "@/foundry/shell";
import { JobRow } from "./JobRow";
import styles from "./JobTray.module.css";

export const STRIP_HEIGHT = 28;
const MIN_HEIGHT = 200;

function clampHeight(px: number): number {
  const max = Math.max(MIN_HEIGHT, Math.round(window.innerHeight * 0.6));
  return Math.min(max, Math.max(MIN_HEIGHT, px));
}

export interface TrayStats {
  /** The list: active jobs, then finished ones (quiet jobs leave once finished). */
  jobs: JobView[];
  /** Counts of what the list shows. */
  counts: ReturnType<typeof countJobs>;
  /** Average progress of the running jobs (-1 = indeterminate). */
  aggregate: { value: number; status: MeterStatus };
  /** Failures not yet seen with the list open. */
  newFailures: number;
  failedIds: string[];
  /** "2 running · 1 queued" (what the strip and the taskbar's Jobs item say). */
  summary: string;
  /** Foreground jobs running or queued (what the Jobs item counts). */
  foreground: number;
}

/** What the job strip, the Activity flyout and the taskbar's Jobs item share. */
export function useTrayStats(): TrayStats {
  const ordered = useOrderedJobs();
  // Quiet jobs (Paint+'s per-stroke Lab calls) leave the list once finished.
  const jobs = useMemo(() => ordered.filter((j) => isActive(j) || !j.quiet), [ordered]);
  // The strip counts what the list shows.
  const counts = useMemo(() => countJobs(jobs), [jobs]);
  const byId = useJobs((s) => s.byId);

  const aggregate = useMemo(() => {
    const running = Object.values(byId).filter((j) => j.status === JobStatus.JobRunning);
    if (running.length === 0) return { value: 0, status: "queued" as MeterStatus };
    if (running.some((j) => j.progress < 0)) return { value: -1, status: "running" as MeterStatus };
    const mean = running.reduce((a, j) => a + j.progress, 0) / running.length;
    return { value: mean, status: "running" as MeterStatus };
  }, [byId]);

  // Failures count as "new" until the tray has been open with them in the list. Quiet jobs (background
  // indexing, Paint+'s Lab calls) never show in the list, so their failures don't count either.
  const seenFailed = useUI((s) => s.seenFailed);
  const failedIds = useJobs(useShallow((s) => Object.values(s.byId).filter((j) => j.status === JobStatus.JobFailed && !j.quiet).map((j) => j.id)));
  const newFailures = failedIds.filter((id) => !seenFailed.includes(id)).length;

  // Background work (Smart search indexing new files, Paint+'s Lab) is counted apart, so a strip that
  // says "1 running" after a pipeline stopped isn't read as the pipeline still going.
  const fg = useMemo(() => countJobs(jobs.filter((j) => !j.quiet)), [jobs]);
  const background = counts.running + counts.queued - fg.running - fg.queued;
  const parts: string[] = [];
  if (fg.running) parts.push(`${fg.running} running`);
  if (fg.queued) parts.push(`${fg.queued} queued`);
  if (fg.running === 0 && fg.queued === 0) parts.push(counts.done > 0 ? `${counts.done} done` : "Idle");
  if (background > 0) parts.push(`${background} in the background`);
  return { jobs, counts, aggregate, newFailures, failedIds, summary: parts.join(" · "), foreground: fg.running + fg.queued };
}

/** Marks every failure as seen while the list is open (the job list was the place to see them). */
export function useMarkFailedSeen(open: boolean, failedIds: string[]): void {
  useEffect(() => {
    if (open && failedIds.length > 0) useUI.getState().markFailedSeen(failedIds);
  }, [open, failedIds]);
}

function clearFinished(): void {
  useJobs
    .getState()
    .clearFinished()
    .catch((e: unknown) => toast({ tone: "danger", title: toAppError(e).message }));
}

/**
 * The tray's content, unchanged (Phase 28 §9): a header with the job count and Clear finished,
 * Foundry's line, and the job rows. The job strip and the Activity flyout both render it.
 */
export function JobListPanel({ stats, onClose }: { stats: TrayStats; onClose: () => void }) {
  const { jobs, counts } = stats;
  // Foundry's agent runs aren't jobs (long, resumable): one line stands for them (SPEC Phase 26 §12).
  const foundry = useFoundryActivity();
  const foundryLine = foundryTrayLine(foundry.running, foundry.needsYou);
  const finished = counts.done + counts.failed + counts.cancelled;
  return (
    <>
      <div className={styles.header}>
        <span data-tip="Jobs in this list, including finished ones">
          {counts.total} {counts.total === 1 ? "job" : "jobs"}
        </span>
        <span className={styles.spacer} />
        <Button size="sm" variant="ghost" onClick={clearFinished} disabled={finished === 0} data-tip={finished === 0 ? "Nothing finished to clear yet" : "Remove finished, failed and cancelled jobs from this list (your files stay)"}>
          Clear finished
        </Button>
        <IconButton size="sm" icon="chevron-down" label="Collapse" data-tip="Close the job list" onClick={onClose} />
      </div>
      <div className={styles.list}>
        {foundryLine && (
          <button
            type="button"
            className={styles.foundry}
            onClick={() => useUI.getState().navigate(FOUNDRY_MODULE_ID)}
            data-tip="Foundry's agents run apart from jobs; open Foundry to see them"
          >
            <Icon name="hexagon" size={14} />
            <span>{foundryLine}</span>
          </button>
        )}
        {jobs.length === 0 && !foundryLine ? (
          <div className={styles.empty}>No jobs yet. Paste a link anywhere to start a download.</div>
        ) : (
          jobs.map((j) => <JobRow key={j.id} job={j} />)
        )}
      </div>
    </>
  );
}

/** The bottom job strip (tool windows keep it; the desktop's taskbar uses the Activity flyout instead). */
export function JobTray() {
  const open = useUI((s) => s.trayOpen);
  const height = useUI((s) => s.trayHeight);
  const setOpen = useUI((s) => s.setTrayOpen);
  const setHeight = useUI((s) => s.setTrayHeight);
  const stats = useTrayStats();
  const { counts, aggregate, newFailures, failedIds, summary } = stats;
  const [resizing, setResizing] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  useMarkFailedSeen(open, failedIds);

  const effective = clampHeight(height);
  const px = open ? effective : STRIP_HEIGHT;

  // Keep the toaster above the tray.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--toaster-bottom", `${px + 16}px`);
  }, [px]);

  const startResize = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      setResizing(true);
      const startY = e.clientY;
      const startH = effective;
      const move = (ev: PointerEvent) => setHeight(clampHeight(startH + (startY - ev.clientY)));
      const up = () => {
        setResizing(false);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [effective, setHeight],
  );

  return (
    <section
      ref={rootRef}
      className={cx(styles.tray, resizing && styles.resizing)}
      style={{ height: px }}
      aria-label="Job tray"
    >
      {open && <div className={styles.handle} onPointerDown={startResize} role="separator" aria-orientation="horizontal" data-tip="Drag up or down to resize the job tray" />}
      <button
        type="button"
        className={styles.strip}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Toggle job tray"
        data-tip={open ? "Hide the list of jobs" : "Show running, queued and finished jobs"}
        data-tip-kbd="Mod+J"
      >
        <Meter tip="Average progress of all running jobs" className={styles.meter} value={aggregate.value} status={aggregate.status} size="sm" label="Overall progress" />
        <span className={styles.summary}>{summary}</span>
        {newFailures > 0 ? (
          <span data-tip="Jobs that stopped with an error since you last opened the tray; open it to see why or retry" className={cx(styles.summary, styles.failed)}>
            {newFailures} new {newFailures === 1 ? "failure" : "failures"}
          </span>
        ) : counts.failed > 0 ? (
          <span data-tip="Jobs that stopped with an error (already seen); open the tray to retry or clear them" className={styles.summary}>
            {counts.failed} failed
          </span>
        ) : null}
        <span className={styles.spacer} />
        <Kbd combo="Mod+J" />
        <span className={styles.chev}>
          <Icon name={open ? "chevron-down" : "chevron-up"} size={14} />
        </span>
      </button>
      {open && <JobListPanel stats={stats} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** "Foundry · 3 running · 1 needs you" ("" when Foundry is idle). */
export function foundryTrayLine(running: number, needsYou: number): string {
  const parts: string[] = [];
  if (running > 0) parts.push(`${running} running`);
  if (needsYou > 0) parts.push(`${needsYou} ${needsYou === 1 ? "needs" : "need"} you`);
  return parts.length ? `Foundry · ${parts.join(" · ")}` : "";
}
