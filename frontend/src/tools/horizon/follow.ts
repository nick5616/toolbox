/**
 * Export and video jobs are followed into the result list. Kept apart from the
 * sheet so a window that slept can pick its jobs up again.
 */
import { toast } from "@/components";
import { JobStatus, type Job } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import type { Session } from "./session";
import { useHorizon, type FileResult } from "./store";

export const addResult = (r: FileResult) => useHorizon.getState().set({ results: [r, ...useHorizon.getState().results.filter((x) => x.path !== r.path)].slice(0, 12) });

export function followExports(session: Session, jobs: Job[]) {
  for (const j of jobs) {
    // The copy Submit returns says "queued"; if the job has already reported
    // itself, that would put a running export back in the queue.
    if (!useJobs.getState().byId[j.id]) useJobs.getState().upsert(j);
    useHorizon.getState().set({ jobs: [...useHorizon.getState().jobs, j.id] });
    session.watchJob(j.id, {
      onDone: (job) => {
        useHorizon.getState().set({ jobs: useHorizon.getState().jobs.filter((x) => x !== job.id) });
        if (job.status === JobStatus.JobFailed) return toast({ title: job.error || "The export didn't finish", tone: "danger" });
        if (job.status !== JobStatus.JobDone) return;
        const out = job.outputs;
        const first = out.find((o) => / unmastered\b/.test(o.name) === false) ?? out[0];
        if (!first) return;
        addResult({ path: first.path, outputId: first.id, label: out.length > 1 ? `${first.name} and ${out.length - 1} more` : first.name });
      },
    });
  }
}
