import { EmptyState, IconButton, Section } from "@/components";
import { copyText } from "@/lib/copy";
import { OutputKind } from "@/lib/api";
import { FailedJobs } from "@/tools/_kit/FailedJobs";
import { ResultRow } from "@/tools/_kit/ResultRow";
import { MODULE_ID } from "./options";
import { fileResultNotes, parseFileResult, type FileResult } from "./fileMode";
import { isActive, useOrderedJobs } from "@/state/jobs";
import { useRecentOutputs, type OutputView } from "@/state/library";
import { JobRow } from "@/shell/JobRow";
import { useMemo } from "react";
import styles from "./RecentDownloads.module.css";

const KIND_ICON: Record<string, string> = {
  [OutputKind.KindAudio]: "music",
  [OutputKind.KindVideo]: "film",
  [OutputKind.KindImage]: "image",
  [OutputKind.KindDocument]: "file-text",
};

/** SHA-256, kind and the warnings of a file-mode download, under its row. */
function FileDetails({ r }: { r: FileResult }) {
  const notes = fileResultNotes(r);
  return (
    <div className={styles.details}>
      <span className={styles.detailLine}>
        <span data-tip="What the first bytes of the file say it is">{r.kind}</span>
        <code className={styles.hash} data-tip="SHA-256 of the file. Compare it with the one the site publishes">
          {r.sha256}
        </code>
        <IconButton size="sm" icon="copy" label="Copy SHA-256" data-tip="Copy the SHA-256" onClick={() => void copyText(r.sha256, { what: "SHA-256" })} />
      </span>
      {notes.map((n) => (
        <p key={n} className={styles.note} role="note">
          {n}
        </p>
      ))}
    </div>
  );
}

function OutputRow({ o, result }: { o: OutputView; result?: FileResult }) {
  return (
    <li>
      <ResultRow
        path={o.path}
        outputId={o.id}
        missing={o.missing}
        name={o.name}
        sizeBytes={o.sizeBytes}
        at={o.createdAt}
        icon={KIND_ICON[o.kind] ?? "file"}
        moduleId={MODULE_ID}
        extra={<IconButton size="sm" icon="copy" label="Copy path" data-tip="Copy the full path of this file" onClick={() => void copyText(o.path, { what: "path" })} />}
      />
      {result && <FileDetails r={result} />}
    </li>
  );
}

export function RecentDownloads() {
  const jobs = useOrderedJobs(MODULE_ID);
  const active = useMemo(() => jobs.filter(isActive), [jobs]);
  const recent = useRecentOutputs(MODULE_ID, 20);
  const results = useMemo(() => {
    const m = new Map<string, FileResult>();
    for (const j of jobs) {
      const r = parseFileResult(j.resultJson);
      if (r) m.set(j.id, r);
    }
    return m;
  }, [jobs]);
  return (
    <>
      {active.length > 0 && (
        <Section label="Active" tip="Downloads that are queued or running">
          <div className={styles.jobs}>
            {active.map((j) => (
              <JobRow key={j.id} job={j} compact />
            ))}
          </div>
        </Section>
      )}
      <FailedJobs moduleId={MODULE_ID} />
      <Section label="Results" tip="The latest files this tool saved to your library">
        {recent.length === 0 ? (
          <EmptyState icon="download" title="Nothing downloaded yet." body="Paste a link above, or anywhere in the app." />
        ) : (
          <ul className={styles.list}>
            {recent.map((o) => (
              <OutputRow key={o.id} o={o} result={results.get(o.jobId)} />
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
