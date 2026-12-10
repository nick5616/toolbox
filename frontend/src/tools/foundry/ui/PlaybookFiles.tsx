import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/Button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TextArea } from "@/components/TextArea";
import { toast } from "@/components/toast";
import { FoundryService, type FoundryPlaybookFile, type FoundryPlaybookVersion } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { Markdown } from "@/foundry/md/Markdown";
import { Chip, Empty, usd } from "./kit";
import { useLedger } from "./ledgerData";
import { pct, firstPassRate, queryFor, rowForVersion } from "./ledgerLogic";
import styles from "./playbook.module.css";

const when = (ms: number) => (ms > 0 ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

/** What a file is for, in a line. */
const PURPOSE: Readonly<Record<string, string>> = {
  "principles.md": "Shared by every run",
  "spec.md": "Opus writes the spec",
  "build.md": "Sonnet builds it",
  "fix.md": "Fixing failed tests",
  "rework.md": "Reworking what you sent back",
  "verify.md": "Haiku runs the tests",
  "critic.md": "The critic's review",
  "retro.md": "Lessons after an item",
  "scout.md": "Scout's research",
  "triage.md": "Sizing a new item",
};

function History({ versions, current }: { versions: readonly FoundryPlaybookVersion[]; current: string }) {
  const q = useMemo(() => queryFor("all", "playbook", 0), []);
  const ledger = useLedger(q);
  const ordered = useMemo(() => [...versions].sort((a, b) => b.createdAt - a.createdAt), [versions]);
  if (ordered.length === 0) return null;
  return (
    <section className={styles.history} aria-label="Version history">
      <h3 className={styles.h}>Versions</h3>
      <ol className={styles.versions}>
        {ordered.map((v) => {
          const r = ledger.data ? rowForVersion(ledger.data.rows, v.hash) : undefined;
          return (
            <li key={v.hash} aria-current={v.hash === current ? "true" : undefined}>
              <code className={styles.hash}>{v.hash.slice(0, 7)}</code>
              <span className={styles.vnote}>{v.note || "edited"}</span>
              {v.hash === current && <Chip tone="ichor">current</Chip>}
              <span className={styles.dim}>{when(v.createdAt)}</span>
              {r && r.items > 0 && (
                <span className={styles.dim} title="From the Ledger">
                  {r.items} done · first pass {pct(firstPassRate(r))} · median {usd(r.medianUsd)}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export interface PlaybookFilesProps {
  files: readonly FoundryPlaybookFile[];
  version: string;
  versions: readonly FoundryPlaybookVersion[];
  /** Called after a save or reset so the parent reloads. */
  onChanged: () => Promise<void>;
}

/** The playbook's files, rendered; Edit overrides one, Reset drops the override (SPEC §10.1). */
export function PlaybookFiles({ files, version, versions, onChanged }: PlaybookFilesProps) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingFile, setPendingFile] = useState("");

  // Select the first file once they load, and again if the selected one vanishes.
  useEffect(() => {
    if (files.length > 0 && !files.some((f) => f.name === name)) setName(files[0]!.name);
  }, [files, name]);
  const file = files.find((f) => f.name === name);

  const act = async (what: string, fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
      after?.();
    } catch (e) {
      toast({ title: `Couldn't ${what}`, description: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  if (files.length === 0) return <Empty title="No playbook files yet" />;
  return (
    <div className={styles.files}>
      <nav className={styles.fileList} aria-label="Playbook files">
        {files.map((f) => (
          <button
            key={f.name}
            type="button"
            className={styles.fileBtn}
            aria-current={f.name === name ? "true" : undefined}
            onClick={() => {
              if (f.name === name) return;
              if (editing && draft !== (file?.content ?? "")) {
                setPendingFile(f.name);
                return;
              }
              setEditing(false);
              setName(f.name);
            }}
          >
            <span className={styles.fileName}>{f.name}</span>
            <span className={styles.dim}>{PURPOSE[f.name] ?? ""}</span>
            {f.overridden && (
              <Chip tone="sunstone" title="You changed this file; Reset brings the default back">
                edited
              </Chip>
            )}
          </button>
        ))}
      </nav>

      <div className={styles.fileBody}>
        {file && (
          <>
            <header className={styles.fileHead}>
              <h3 className={styles.fileTitle}>{file.name}</h3>
              <span className={styles.dim}>
                Playbook version <code>{version.slice(0, 7)}</code>
              </span>
              <span className={styles.grow} />
              {editing ? (
                <>
                  <Button size="sm" onClick={() => setEditing(false)} disabled={busy}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="save"
                    loading={busy}
                    disabled={draft === file.content}
                    title={draft === file.content ? "Nothing changed" : "Saves a new playbook version"}
                    onClick={() => void act("save the file", () => FoundryService.SavePlaybookFile(file.name, draft), () => setEditing(false))}
                  >
                    Save
                  </Button>
                </>
              ) : (
                <>
                  {file.overridden && (
                    <Button size="sm" icon="rotate-ccw" disabled={busy} onClick={() => setConfirmReset(true)}>
                      Reset to default
                    </Button>
                  )}
                  <Button
                    size="sm"
                    icon="pencil"
                    onClick={() => {
                      setDraft(file.content);
                      setEditing(true);
                    }}
                  >
                    Edit
                  </Button>
                </>
              )}
            </header>
            {editing ? (
              <TextArea mono minRows={18} maxRows={40} aria-label={`Edit ${file.name}`} value={draft} onChange={(e) => setDraft(e.target.value)} />
            ) : (
              <article className={styles.doc} aria-label={file.name}>
                <Markdown source={file.content} />
              </article>
            )}
          </>
        )}
        <History versions={versions} current={version} />
      </div>

      <ConfirmDialog
        open={pendingFile !== ""}
        title="Discard your changes?"
        body={`You haven't saved your edits to ${file?.name ?? "this file"}.`}
        confirmLabel="Discard"
        tone="danger"
        onCancel={() => setPendingFile("")}
        onConfirm={() => {
          setEditing(false);
          setName(pendingFile);
          setPendingFile("");
        }}
      />
      <ConfirmDialog
        open={confirmReset}
        title={`Reset ${file?.name ?? "this file"} to the default?`}
        body="Your edits to this file are dropped and a new playbook version is recorded."
        confirmLabel="Reset"
        tone="danger"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          if (file) void act("reset the file", () => FoundryService.ResetPlaybookFile(file.name));
        }}
      />
    </div>
  );
}
