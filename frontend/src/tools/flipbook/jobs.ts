/** Waits for a job to finish through the shared job store. */
import { JobStatus } from "@/lib/api";
import { useJobs } from "@/state/jobs";

export function waitForJob(jobId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let off: (() => void) | null = null;
    const check = (): boolean => {
      const j = useJobs.getState().byId[jobId];
      if (!j) return false;
      if (j.status === JobStatus.JobDone) resolve();
      else if (j.status === JobStatus.JobFailed) reject(new Error(j.error || "The job failed"));
      else if (j.status === JobStatus.JobCancelled) reject(new Error("Cancelled"));
      else return false;
      off?.();
      return true;
    };
    if (check()) return;
    off = useJobs.subscribe(() => void check());
  });
}
