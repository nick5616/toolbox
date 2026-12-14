import { useEffect, useState } from "react";
import { Button, EmptyState, IconButton, TextArea } from "@/components";
import { FilesService, WorkbenchService, type WorkbenchLogEntry } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { ResultRow } from "@/tools/_kit";
import type { PanelProps } from "./ActionsPanel";
import { baseName } from "./logic";
import { attempt } from "./useProject";
import styles from "./Workbench.module.css";

/** The build log: dated entries in the project's note, newest first. */
export function LogPanel({ project, act }: PanelProps) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [entries, setEntries] = useState<WorkbenchLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const stamp = project.doc.lastLogAt;

  useEffect(() => {
    let live = true;
    void attempt(WorkbenchService.Log(project.id)).then((list) => {
      if (live && list) setEntries(list ?? []);
    });
    return () => {
      live = false;
    };
  }, [project.id, stamp]);

  const attach = async () => {
    const picked = await attempt(FilesService.PickWith("Attach files to this entry", null, true));
    if (picked?.length) setFiles((cur) => [...cur, ...picked.filter((p) => !cur.includes(p))]);
  };

  const add = async () => {
    if (busy || (!text.trim() && files.length === 0)) return;
    setBusy(true);
    const ok = await act((id) => WorkbenchService.AddLog(id, text, files));
    setBusy(false);
    if (ok) {
      setText("");
      setFiles([]);
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.composer}>
        <TextArea
          aria-label="Log entry"
          placeholder="What did you do? What did you learn?"
          minRows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void add();
            }
          }}
        />
        {files.length > 0 && (
          <div className={styles.chips}>
            {files.map((f) => (
              <span key={f} className={styles.chip} data-tip={displayPath(f)}>
                <span>{baseName(f)}</span>
                <IconButton size="sm" icon="x" label={`Don't attach ${baseName(f)}`} onClick={() => setFiles((cur) => cur.filter((x) => x !== f))} />
              </span>
            ))}
          </div>
        )}
        <div className={styles.bar}>
          <Button size="sm" variant="ghost" icon="link" onClick={() => void attach()}>
            Attach files
          </Button>
          <span className={styles.grow} />
          <Button variant="primary" icon="plus" kbd="Mod+Enter" loading={busy} disabled={!text.trim() && files.length === 0} onClick={() => void add()}>
            Add to log
          </Button>
        </div>
      </div>
      {project.notePath ? (
        <ResultRow path={project.notePath} name={baseName(project.notePath)} icon="file-text" moduleId="workbench" meta="The log, as a note in Notes/Projects" />
      ) : (
        <p className={styles.hint}>The log note is created with your first entry.</p>
      )}
      {entries.length === 0 ? (
        <EmptyState icon="scroll-text" title="Nothing logged yet" body="Short entries add up: what you tried, what worked, what's next." />
      ) : (
        entries.map((e, i) => (
          <article key={`${e.heading}-${i}`} className={styles.entry} data-testid="log-entry">
            <div className={styles.entryHead}>{e.heading}</div>
            <p className={styles.entryBody}>{e.body}</p>
          </article>
        ))
      )}
    </div>
  );
}
