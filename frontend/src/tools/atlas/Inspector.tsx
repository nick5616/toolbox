import { useEffect, useMemo, useState } from "react";
import { Button, Icon, IconButton, Section, Spinner, cx, toast } from "@/components";
import type { AtlasModel } from "@/atlas/model";
import { NODE_KINDS } from "@/atlas/model";
import { AtlasService, type AtlasRelatedItem } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { openTool } from "@/lib/openTool";
import { announceWhenDone, useJobs } from "@/state/jobs";
import { FileActions, RecentResults, ResultRow, TextActions, formatResultDate } from "../_kit";
import { openLabel, useOutputId } from "./actions";
import styles from "./atlas.module.css";

const KIND_ICON = ["file-text", "folder-kanban", "file", "wrench", "workflow", "hash"] as const;
const KIND_NAME: Record<(typeof NODE_KINDS)[number], string> = { note: "Note", project: "Project", file: "File", tool: "Tool", pipeline: "Pipeline", tag: "Tag" };
const MAX_LINKS = 10;

export interface InspectorProps {
  model: AtlasModel;
  selected: number;
  /** A path is being traced from the selected node: the next click picks its other end. */
  tracing: boolean;
  onSelect(i: number): void;
  onOpen(i: number): void;
  onAround(i: number): void;
  onTrace(): void;
  onClear(): void;
}

function relatedText(name: string, items: AtlasRelatedItem[]): string {
  const lines = items.map((it) => `- ${it.kind === "note" ? `[[${it.name}]]` : it.name} (${it.path}) — ${(it.why ?? []).join(", ")}`);
  return `# Related to ${name}\n\n${lines.join("\n")}\n`;
}

export function Inspector(p: InspectorProps) {
  const { model: m, selected: i } = p;
  if (i < 0 || i >= m.n) return <IdleCard total={m.total} shown={m.n} truncated={m.truncated} />;
  return <NodeCard {...p} />;
}

function IdleCard({ total, shown, truncated }: { total: number; shown: number; truncated: boolean }) {
  return (
    <aside className={styles.inspector} aria-label="Atlas details">
      <div className={styles.idle}>
        <Icon name="orbit" size={18} />
        <p>
          Pick a point to light up what it connects to. Double-click opens it. Brighter means newer, and an orange glow means work is running.
        </p>
        <p className={styles.dim}>{truncated ? `Showing the ${shown.toLocaleString()} most recent of ${total.toLocaleString()}.` : `${shown.toLocaleString()} things.`}</p>
      </div>
      <RecentResults moduleId="atlas" label="Related lists" limit={4} icon="orbit" tip="Lists made by Find related, newest first" />
    </aside>
  );
}

function NodeCard({ model: m, selected: i, tracing, onSelect, onOpen, onAround, onTrace, onClear }: InspectorProps) {
  const kind = NODE_KINDS[m.kind[i]!] ?? "file";
  const path = m.paths[i]!;
  const isFile = kind === "file" || kind === "note";
  const outputId = useOutputId(kind === "file" ? path : "");
  const open = openLabel(m, i);
  const links = useMemo(() => {
    const out: number[] = [];
    for (let k = m.adjStart[i]!; k < m.adjStart[i + 1]!; k++) out.push(m.adj[k]!);
    out.sort((a, b) => m.deg[b]! - m.deg[a]! || a - b);
    return out;
  }, [m, i]);

  const [related, setRelated] = useState<AtlasRelatedItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRelated(null), [m, i]);

  const findRelated = async () => {
    setBusy(true);
    try {
      setRelated((await AtlasService.Related(path, 12)) ?? []);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  const saveList = async () => {
    try {
      const opts = await AtlasService.Defaults();
      const jobs = (await AtlasService.Enqueue([path], opts)) ?? [];
      for (const j of jobs) {
        useJobs.getState().upsert(j);
        announceWhenDone(j.id);
      }
      toast({ title: "Saving the list to Related in your library", tone: "neutral" });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };

  return (
    <aside className={styles.inspector} aria-label={`${KIND_NAME[kind]}: ${m.labels[i]}`}>
      <header className={styles.insHead}>
        <Icon name={KIND_ICON[m.kind[i]!] ?? "file"} size={16} />
        <div className={styles.insTitle}>
          <span className={styles.insName} data-tip={path ? displayPath(path) : m.labels[i]}>
            {m.labels[i]}
          </span>
          <span className={styles.dim}>
            {KIND_NAME[kind]}
            {m.at[i]! > 0 ? ` · ${formatResultDate(m.at[i]!)}` : ""}
          </span>
        </div>
        <IconButton size="sm" icon="x" label="Clear selection" onClick={onClear} />
      </header>

      <div className={styles.insActions}>
        <Button size="sm" variant="primary" data-tip={open.tip} onClick={() => (kind === "tag" ? onAround(i) : onOpen(i))}>
          {open.label}
        </Button>
        <Button size="sm" variant="secondary" data-tip="Show only this and what is within two steps of it" onClick={() => onAround(i)}>
          Around this
        </Button>
        <Button size="sm" variant="secondary" data-tip={tracing ? "Click another point to trace the way between them (Esc cancels)" : "Pick a second point and light the path between the two"} aria-pressed={tracing} onClick={onTrace}>
          {tracing ? "Pick the other end…" : "Trace a path"}
        </Button>
      </div>

      {isFile && path !== "" && (
        <div className={styles.insFile}>
          <FileActions path={path} outputId={outputId || undefined} moduleId="atlas" />
        </div>
      )}

      <Section label={`Connected (${links.length})`} tip="What this is linked to, most connected first">
        {links.length === 0 ? (
          <p className={styles.dim}>Nothing is connected to this yet.</p>
        ) : (
          <ul className={styles.links}>
            {links.slice(0, MAX_LINKS).map((j) => (
              <li key={j}>
                <button type="button" className={styles.linkRow} data-tip={m.paths[j] ? displayPath(m.paths[j]!) : m.labels[j]} onClick={() => onSelect(j)}>
                  <Icon name={KIND_ICON[m.kind[j]!] ?? "file"} size={13} />
                  <span>{m.labels[j]}</span>
                </button>
              </li>
            ))}
            {links.length > MAX_LINKS && <li className={styles.dim}>and {links.length - MAX_LINKS} more</li>}
          </ul>
        )}
      </Section>

      {isFile && (
        <Section label="Related" tip="Files and notes tied to this by links, lineage, projects and what looks or reads alike">
          {related === null ? (
            <Button size="sm" variant="secondary" icon="search" loading={busy} data-tip="Look for related files and notes, including look-alikes from Smart search" onClick={() => void findRelated()}>
              Find related
            </Button>
          ) : (
            <>
              {related.length === 0 && <p className={styles.dim}>Nothing related yet.</p>}
              <div className={cx(styles.relatedList)} aria-label="Related files and notes">
                {related.map((it) => (
                  <ResultRow
                    key={`${it.kind}:${it.path}`}
                    path={it.path}
                    name={it.name}
                    icon={it.kind === "note" ? "file-text" : "file"}
                    moduleId="atlas"
                    meta={(it.why ?? []).slice(0, 2).join(", ")}
                    {...(it.kind === "note" ? { onOpen: () => void openTool("notes", [it.path]) } : {})}
                  />
                ))}
              </div>
              <div className={styles.relatedBar}>
                <TextActions text={() => relatedText(m.labels[i]!, related)} filename={`Related to ${m.labels[i]}.md`} what="list" />
                <Button size="sm" variant="secondary" data-tip="Save this list as a Markdown file in Related, in your library" onClick={() => void saveList()}>
                  Save list
                </Button>
              </div>
            </>
          )}
          {busy && related === null && <Spinner size={14} />}
        </Section>
      )}
    </aside>
  );
}
