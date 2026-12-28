import { useMemo, useState } from "react";
import { Banner, Button, Icon, IconButton, Meter, toast } from "@/components";
import { CrateAction, JobStatus, LibraryService } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format";
import { useJobs, type JobView } from "@/state/jobs";
import { ResultRow } from "@/tools/_kit";
import { baseName } from "./options";
import { parseExtractResult, parseTestResult, type ExtractResult, type TestResult } from "./results";
import styles from "./CrateView.module.css";

/** A job this window started. */
export interface Tracked {
  id: string;
  action: CrateAction;
  /** The archive (or the first file for a pack). */
  source: string;
}

const MAX_ROWS = 5;

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const fail = (e: unknown) => toast({ title: toAppError(e).message, tone: "danger" });

function Folded({ title, lines, tone }: { title: string; lines: string[]; tone: "warn" | "info" }) {
  const [open, setOpen] = useState(false);
  if (lines.length === 0) return null;
  return (
    <div className={styles.folded} data-tone={tone}>
      <button type="button" className={styles.foldHead} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
        {title} ({lines.length.toLocaleString()})
      </button>
      {open && (
        <ul className={styles.foldList}>
          {lines.slice(0, 200).map((l, i) => (
            <li key={i}>{l}</li>
          ))}
          {lines.length > 200 && <li>…and {(lines.length - 200).toLocaleString()} more</li>}
        </ul>
      )}
    </div>
  );
}

function ExtractDone({ job, result }: { job: JobView; result: ExtractResult }) {
  const outputs = job.outputs;
  const folderName = baseName(result.folder);
  const single = outputs.length === 1 ? outputs[0] : undefined;
  // Outside the Library (next to the archive, or a chosen folder) RevealPath refuses; show the first file instead.
  const showFolder = () =>
    void LibraryService.RevealPath(result.folder).catch((e: unknown) => {
      const first = outputs[0];
      if (first) return LibraryService.Reveal(first.id).catch(fail);
      fail(e);
    });
  const open = () => {
    if (single) void LibraryService.Open(single.id).catch(fail);
    else showFolder();
  };
  const saveCopies = () =>
    void LibraryService.SaveCopies(outputs.map((o) => o.id))
      .then((dst) => dst && toast({ title: `Saved copies to ${displayPath(dst)}`, tone: "success" }))
      .catch(fail);
  return (
    <div className={styles.result}>
      <div className={styles.resultHead}>
        <Icon name="folder-open" size={16} className={styles.ok} />
        <span className={styles.resultText}>
          Unpacked {plural(result.files, "file", "files")} ({formatBytes(result.bytes)}) into <strong data-tip={displayPath(result.folder)}>{folderName}</strong>
        </span>
        <span className={styles.resultActions}>
          <Button size="sm" variant="secondary" icon="folder-open" data-tip="Show the folder in your file manager" onClick={showFolder}>
            Show in folder
          </Button>
          <Button size="sm" variant="secondary" icon="external-link" data-tip={single ? "Open the file in its default app" : "Open the folder"} onClick={open}>
            Open
          </Button>
          <Button size="sm" variant="secondary" icon="download" disabled={outputs.length === 0} data-tip="Save a copy of everything somewhere else; the unpacked files stay where they are" onClick={saveCopies}>
            Save a copy…
          </Button>
        </span>
      </div>
      {outputs.slice(0, MAX_ROWS).map((o) => (
        <ResultRow key={o.id} path={o.path} outputId={o.id} missing={o.missing} sizeBytes={o.sizeBytes} moduleId="crate" />
      ))}
      {outputs.length > MAX_ROWS && <p className={styles.note}>…and {(outputs.length - MAX_ROWS).toLocaleString()} more in the folder.</p>}
      <Folded title="Not unpacked" lines={result.skipped} tone="warn" />
      <Folded title="Renamed to fit this computer" lines={result.renamed} tone="info" />
    </div>
  );
}

function TestDone({ result }: { result: TestResult }) {
  if (result.ok) {
    return (
      <div className={styles.result}>
        <div className={styles.resultHead}>
          <Icon name="circle-check" size={16} className={styles.ok} />
          <span className={styles.resultText}>All {plural(result.files, "file", "files")} read back correctly. The archive is fine.</span>
        </div>
      </div>
    );
  }
  return (
    <Banner tone="warn" title={`${plural(result.bad.length, "file is", "files are")} damaged`}>
      <ul className={styles.foldList}>
        {result.bad.slice(0, 50).map((b, i) => (
          <li key={i}>{b}</li>
        ))}
      </ul>
    </Banner>
  );
}

function JobCard({ tracked, onDismiss }: { tracked: Tracked; onDismiss: (id: string) => void }) {
  const job = useJobs((s) => s.byId[tracked.id]);
  const extract = useMemo(() => (job?.status === JobStatus.JobDone && tracked.action === CrateAction.ActionExtract ? parseExtractResult(job.resultJson) : null), [job, tracked.action]);
  const test = useMemo(() => (job?.status === JobStatus.JobDone && tracked.action === CrateAction.ActionTest ? parseTestResult(job.resultJson) : null), [job, tracked.action]);
  if (!job) return null;
  const name = baseName(tracked.source);
  const verb = tracked.action === CrateAction.ActionExtract ? "Unpacking" : tracked.action === CrateAction.ActionTest ? "Testing" : "Packing";
  const dismiss = <IconButton size="sm" icon="x" label="Dismiss" onClick={() => onDismiss(tracked.id)} />;

  if (job.status === JobStatus.JobQueued || job.status === JobStatus.JobRunning) {
    return (
      <div className={styles.result} aria-live="polite">
        <div className={styles.resultHead}>
          <span className={styles.resultText} data-tip={displayPath(tracked.source)}>
            {job.status === JobStatus.JobQueued ? "Waiting to start: " : `${verb} `}
            <strong>{name}</strong>
            {job.message ? ` · ${job.message}` : ""}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void useJobs.getState().cancel(job.id)}>
            Cancel
          </Button>
        </div>
        <Meter value={job.progress} status={job.status === JobStatus.JobQueued ? "queued" : "running"} size="sm" label={`${verb} ${name}`} />
      </div>
    );
  }
  if (job.status === JobStatus.JobFailed) {
    return (
      <Banner tone="danger" title={`${verb} ${name} didn't finish`} action={dismiss}>
        {job.error}
        {job.errorHint ? ` ${job.errorHint}` : ""}
      </Banner>
    );
  }
  if (job.status === JobStatus.JobCancelled) {
    return (
      <Banner tone="info" title={`Stopped ${verb.toLowerCase()} ${name}`} action={dismiss}>
        Anything half-written was removed.
      </Banner>
    );
  }
  // Done.
  if (extract) return <ExtractDone job={job} result={extract} />;
  if (test) return <TestDone result={test} />;
  const first = job.outputs[0];
  return (
    <div className={styles.result}>
      <div className={styles.resultHead}>
        <Icon name="circle-check" size={16} className={styles.ok} />
        <span className={styles.resultText}>{tracked.action === CrateAction.ActionPack ? "Archive made" : "Done"}</span>
        {dismiss}
      </div>
      {first && <ResultRow path={first.path} outputId={first.id} missing={first.missing} sizeBytes={first.sizeBytes} moduleId="crate" icon="archive" />}
    </div>
  );
}

/** What this window's jobs are doing and what they made. */
export function Activity({ tracked, onDismiss }: { tracked: readonly Tracked[]; onDismiss: (id: string) => void }) {
  if (tracked.length === 0) return null;
  return (
    <div className={styles.activity} role="region" aria-label="Results">
      {tracked.map((t) => (
        <JobCard key={t.id} tracked={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
