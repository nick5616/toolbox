/**
 * "Glam needs its face models (≈ 20 MB) and FFmpeg" (SPEC §7.3): one banner with the install button for what the
 * tool needs (the Glam pack). The DepsGate above names FFmpeg; this one covers the face models, which aren't a dep
 * the gate knows. When the install finishes the photo is opened again.
 */
import { useEffect, useRef, useState } from "react";
import { Banner, Button, toast } from "@/components";
import { PacksService, JobStatus } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJobs } from "@/state/jobs";

export function InstallModelsBanner({ onInstalled }: { onInstalled: () => void }) {
  const [jobId, setJobId] = useState("");
  const [busy, setBusy] = useState(false);
  const job = useJobs((s) => (jobId ? s.byId[jobId] : undefined));
  const done = useRef(false);

  useEffect(() => {
    if (!job || done.current) return;
    if (job.status === JobStatus.JobDone) {
      done.current = true;
      onInstalled();
    }
  }, [job, onInstalled]);

  const install = async () => {
    setBusy(true);
    try {
      const j = await PacksService.InstallFor("glam");
      useJobs.getState().upsert(j);
      setJobId(j.id);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const active = !!job && (job.status === JobStatus.JobQueued || job.status === JobStatus.JobRunning);
  return (
    <Banner
      tone="info"
      title="Glam needs its face models (≈ 20 MB) and FFmpeg"
      action={
        <Button variant="primary" size="sm" icon="download" loading={busy || active} data-tip="Download the two small face models and set up what Glam needs. They stay on this computer." onClick={() => void install()}>
          Install the Glam pack
        </Button>
      }
    >
      {active && job?.message ? job.message : "Until then colour, sparkles and frames still work; faces are what the face models find."}
    </Banner>
  );
}
