/**
 * Working on it (Phase 28 §8.2): running and queued jobs with their progress,
 * then the last three that finished. Rows select narrowly: a progress tick
 * re-renders only its own row.
 */
import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { Icon, IconButton, Meter, toast, type MeterStatus } from "@/components";
import { JobStatus, LibraryService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { revealLabel } from "@/lib/platform";
import { useModules } from "@/state/modules";
import { isActive, useJobs } from "@/state/jobs";
import { useUI } from "@/state/ui";
import { isApp } from "../apps";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

const FINISHED_SHOWN = 3;

/** Ids of the jobs worth showing: active ones oldest first. Quiet (background) jobs never show. */
function useActiveIds(): string[] {
  return useJobs(
    useShallow((s) =>
      Object.values(s.byId)
        .filter((j) => !j.quiet && isActive(j))
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map((j) => j.id),
    ),
  );
}

/** The last finished (done or failed) jobs, most recent first. */
function useFinishedIds(): string[] {
  return useJobs(
    useShallow((s) => {
      const top: { id: string; at: number }[] = [];
      for (const j of Object.values(s.byId)) {
        if (j.quiet || (j.status !== JobStatus.JobDone && j.status !== JobStatus.JobFailed)) continue;
        const at = j.finishedAt || j.createdAt;
        let i = top.length;
        while (i > 0 && (top[i - 1]?.at ?? 0) < at) i--;
        if (i < FINISHED_SHOWN) {
          top.splice(i, 0, { id: j.id, at });
          if (top.length > FINISHED_SHOWN) top.pop();
        }
      }
      return top.map((t) => t.id);
    }),
  );
}

function openApp(moduleId: string): void {
  if (isApp(moduleId)) useUI.getState().navigate(moduleId);
}

const JobRow = memo(function JobRow({ id }: { id: string }) {
  const job = useJobs((s) => s.byId[id]);
  const mod = useModules((s) => s.byId[job?.moduleId ?? ""]);
  if (!job) return null;
  const active = isActive(job);
  const failed = job.status === JobStatus.JobFailed;
  const status: MeterStatus = job.status === JobStatus.JobQueued ? "queued" : active ? "running" : failed ? "failed" : "done";
  const first = job.outputs[0];
  const clickable = isApp(job.moduleId);
  const pct = job.progress >= 0 ? `${Math.round(job.progress * 100)}%` : "";
  return (
    <div className={styles.row} data-job={job.id}>
      <button type="button" className={styles.main} aria-disabled={!clickable} data-tip={clickable ? `Open ${mod?.name ?? job.moduleId}` : undefined} onClick={() => openApp(job.moduleId)}>
        <Icon name={mod?.icon || "box"} size={16} className={styles.rowIcon} />
        <span className={styles.text}>
          <span className={styles.name}>{job.title || mod?.name || job.moduleId}</span>
          {active ? (
            <Meter value={job.status === JobStatus.JobQueued ? 0 : job.progress} status={status} size="sm" label={`${job.title} progress`} />
          ) : (
            <span className={failed ? `${styles.meta} ${styles.danger}` : styles.meta}>{failed ? job.error || "Failed" : "Done"}</span>
          )}
        </span>
        {active ? <span className={styles.pct}>{job.status === JobStatus.JobQueued ? "queued" : pct}</span> : null}
      </button>
      <span className={styles.rowActions}>
        {active ? (
          <IconButton size="sm" icon="x" label={`Cancel ${job.title}`} data-tip="Cancel this job" onClick={() => void useJobs.getState().cancel(job.id)} />
        ) : first ? (
          <>
            <IconButton
              size="sm"
              icon="folder-open"
              label={revealLabel}
              data-tip="Show the result in its folder"
              onClick={() => void LibraryService.Reveal(first.id).catch((e: unknown) => toast({ tone: "danger", title: toAppError(e).message }))}
            />
            <IconButton
              size="sm"
              icon="external-link"
              label="Open"
              data-tip="Open the result in its default app"
              onClick={() => void LibraryService.Open(first.id).catch((e: unknown) => toast({ tone: "danger", title: toAppError(e).message }))}
            />
          </>
        ) : null}
      </span>
    </div>
  );
});

export function JobsWidget() {
  const active = useActiveIds();
  const finished = useFinishedIds();
  const empty = active.length === 0 && finished.length === 0;
  return (
    <WidgetFrame id="jobs" empty={empty} count={active.length}>
      {active.map((id) => (
        <JobRow key={id} id={id} />
      ))}
      {active.length > 0 && finished.length > 0 ? <div className={styles.subhead}>Finished</div> : null}
      {finished.map((id) => (
        <JobRow key={id} id={id} />
      ))}
    </WidgetFrame>
  );
}
