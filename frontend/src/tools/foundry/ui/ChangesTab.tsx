/** The Changes tab (SPEC §8.2): the item's commits, touched files and a unified diff per file. Frozen props. */
import { useEffect, useMemo, useState } from "react";
import { IconButton } from "@/components";
import { FoundryService, type FoundryChange, type FoundryFileDiff, type FoundryItem } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { TextActions } from "@/tools/_kit";
import { combinePatches, parseUnifiedDiff } from "@/foundry/term/diff";
import { Chip, Empty } from "./kit";
import { DiffView } from "./DiffView";
import { absoluteRepoPath, openRepoFile, revealRepoFile } from "./repoFiles";
import styles from "./Changes.module.css";

const STATUS: Record<string, { letter: string; label: string; tone: "verdigris" | "sunstone" | "ember" | "aether" }> = {
  added: { letter: "A", label: "Added", tone: "verdigris" },
  modified: { letter: "M", label: "Modified", tone: "sunstone" },
  deleted: { letter: "D", label: "Deleted", tone: "ember" },
  renamed: { letter: "R", label: "Renamed", tone: "aether" },
};

function when(ms: number): string {
  if (ms <= 0) return "";
  return new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function splitName(p: string): { dir: string; name: string } {
  const i = p.lastIndexOf("/");
  return i < 0 ? { dir: "", name: p } : { dir: p.slice(0, i + 1), name: p.slice(i + 1) };
}

interface Loaded {
  change: FoundryChange;
  files: FoundryFileDiff[];
}

export function ChangesTab({ item }: { item: FoundryItem }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState("");

  // Re-read when the item moves on (new commits, touched files, stage).
  useEffect(() => {
    let live = true;
    FoundryService.Changes(item.id)
      .then((c) => {
        if (!live) return;
        setData({ change: c, files: c.files ?? [] });
        setError("");
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [item.id, item.updatedAt, item.commits?.length, item.touched?.length, item.stage]);

  const files = data?.files ?? [];
  const parsed = useMemo(() => new Map(files.map((f) => [f.path, parseUnifiedDiff(f.patch)] as const)), [files]);
  const current = files.find((f) => f.path === sel) ?? files[0] ?? null;
  const patchText = () => combinePatches(files);

  if (error) return <Empty title="Couldn't read the changes">{error}</Empty>;
  if (!data) return <Empty title="Reading the changes…" />;

  const { change } = data;
  const commits = change.commits ?? [];
  const repoName = splitName(change.repo.replace(/[\\/]+$/, "").replace(/\\/g, "/")).name;

  if (files.length === 0 && commits.length === 0) {
    return (
      <Empty title="Nothing has changed yet">
        <span className={styles.repo}>
          {repoName} · {change.branch || "no branch"}
        </span>
      </Empty>
    );
  }

  const cur = current ? parsed.get(current.path) : undefined;
  const abs = current ? absoluteRepoPath(change.repo, current.path) : "";

  return (
    <div className={styles.tab}>
      <header className={styles.head}>
        <span className={styles.repo} title={displayPath(change.repo)}>
          {repoName}
        </span>
        <Chip tone="ichor" title="Branch">
          {change.branch || "detached"}
        </Chip>
        <span className={styles.count}>
          {commits.length} {commits.length === 1 ? "commit" : "commits"} · {files.length} {files.length === 1 ? "file" : "files"}
        </span>
        <span className={styles.spacer} />
        <TextActions text={patchText} filename={`${item.id}.patch`} what="patch" disabled={files.every((f) => f.binary || !f.patch)} />
      </header>

      <div className={styles.lists}>
        {commits.length > 0 && (
          <ul className={styles.commits} aria-label="Commits">
            {commits.map((c) => (
              <li key={c.sha} className={styles.commit}>
                <code className={styles.sha} title={c.sha}>
                  {c.sha.slice(0, 7)}
                </code>
                <span className={styles.subject} title={c.subject}>
                  {c.subject}
                </span>
                <span className={styles.meta}>
                  {c.files?.length ?? 0} {(c.files?.length ?? 0) === 1 ? "file" : "files"} · {when(c.when)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <ul className={styles.files} aria-label="Changed files">
          {files.map((f) => {
            const st = STATUS[f.status] ?? STATUS.modified!;
            const p = splitName(f.path);
            const d = parsed.get(f.path);
            const on = current?.path === f.path;
            return (
              <li key={f.path} className={styles.fileRow} data-on={on || undefined}>
                <button type="button" className={styles.file} aria-current={on || undefined} onClick={() => setSel(f.path)} title={f.path}>
                  <span className={styles.letter} data-tone={st.tone} aria-label={st.label}>
                    {st.letter}
                  </span>
                  <span className={styles.path}>
                    <span className={styles.dir}>{p.dir}</span>
                    <span className={styles.name}>{p.name}</span>
                  </span>
                  {!f.committed && <Chip tone="sunstone">uncommitted</Chip>}
                  {f.binary ? (
                    <span className={styles.stat}>binary</span>
                  ) : (
                    d && (
                      <span className={styles.stat}>
                        <span className={styles.add}>+{d.adds}</span> <span className={styles.del}>−{d.dels}</span>
                      </span>
                    )
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {current && (
        <section className={styles.diff} aria-label={`Diff of ${current.path}`}>
          <div className={styles.diffHead}>
            <span className={styles.diffPath} title={abs}>
              {current.path}
            </span>
            <span className={styles.spacer} />
            <IconButton size="sm" icon="external-link" label="Open" onClick={() => current && void openRepoFile(item.projectId, current.path)} />
            <IconButton size="sm" icon="folder-open" label="Reveal" onClick={() => current && void revealRepoFile(item.projectId, current.path)} />
            <TextActions text={() => current.patch} filename={`${splitName(current.path).name}.patch`} what="file diff" disabled={current.binary || !current.patch} />
          </div>
          <div className={styles.diffBody}>
            <DiffView key={current.path} diff={cur ?? parseUnifiedDiff("")} binary={current.binary} />
          </div>
        </section>
      )}
    </div>
  );
}
