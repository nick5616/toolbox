/** A run's transcript.jsonl as a structured list (SPEC §9.3): search, tool calls with expandable input/output, copy and save. */
import { modeLabel } from "@/foundry/selectors";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, TextField } from "@/components";
import { FoundryService } from "@/lib/api";
import { on } from "@/lib/events";
import { TextActions } from "@/tools/_kit";
import { filterRows, firstLines, parseTranscript, transcriptToText, type ToolRow, type TranscriptRow } from "@/foundry/term/transcript";
import { tokens, usd, duration, Chip, Empty } from "./kit";
import styles from "./Transcript.module.css";

const PAGE = 400;
const FOLD_LINES = 3;

/** Loads every page of a run's transcript. */
async function loadAll(runId: string): Promise<string[]> {
  const out: string[] = [];
  let offset = 0;
  for (let guard = 0; guard < 500; guard++) {
    const page = await FoundryService.Transcript(runId, offset, PAGE);
    out.push(...(page.lines ?? []));
    if (page.next < 0 || page.next <= offset) break;
    offset = page.next;
  }
  return out;
}

const ToolCall = memo(function ToolCall({ row }: { row: ToolRow }) {
  const [open, setOpen] = useState(false);
  const res = row.result;
  const folded = res ? firstLines(res.text, FOLD_LINES) : null;
  return (
    <div className={styles.tool} data-denied={res?.denied || undefined} data-error={res?.isError || undefined}>
      <button type="button" className={styles.toolHead} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
        <span className={styles.toolName}>{row.name}</span>
        <span className={styles.toolSummary}>{row.summary}</span>
        {res?.denied && <Chip tone="ember">refused</Chip>}
        {res && res.isError && !res.denied && <Chip tone="ember">error</Chip>}
        {!res && <Chip tone="plain">no result</Chip>}
      </button>
      {folded && !open && folded.head && (
        <pre className={styles.out}>
          {folded.head}
          {folded.more > 0 && <span className={styles.more}>{`\n… ${folded.more} more lines`}</span>}
        </pre>
      )}
      {open && (
        <>
          <div className={styles.label}>Input</div>
          <pre className={styles.out}>{row.input}</pre>
          {res && (
            <>
              <div className={styles.label}>{res.isError ? "Error" : "Result"}</div>
              <pre className={styles.out}>{res.text}</pre>
            </>
          )}
        </>
      )}
    </div>
  );
});

function Row({ row }: { row: TranscriptRow }) {
  switch (row.kind) {
    case "init":
      return (
        <div className={styles.init}>
          <Chip tone="ichor">{row.model || "model"}</Chip>
          {row.mode && <Chip title="Permission mode">{modeLabel(row.mode)}</Chip>}
          {row.session && <span className={styles.session}>session {row.session}</span>}
        </div>
      );
    case "text":
      return (
        <div className={styles.text} data-role={row.role}>
          <span className={styles.role}>{row.role === "user" ? "You" : "Claude"}</span>
          <p>{row.text}</p>
        </div>
      );
    case "thinking":
      return (
        <details className={styles.thinking}>
          <summary>Thinking</summary>
          <p>{row.text}</p>
        </details>
      );
    case "tool":
      return <ToolCall row={row} />;
    case "result":
      return (
        <div className={styles.result} data-ok={row.ok}>
          <Chip tone={row.ok ? "verdigris" : "ember"}>{row.ok ? "Finished" : "Failed"}</Chip>
          <span>
            {row.turns} turns · {tokens(row.inTokens + row.cacheRead + row.cacheWrite)} in · {tokens(row.outTokens)} out · {usd(row.costUsd)}
            {row.durationMs > 0 ? ` · ${duration(row.durationMs)}` : ""}
          </span>
          {row.text && <p>{row.text}</p>}
        </div>
      );
  }
}

export function TranscriptView({ runId, live }: { runId: string; live?: boolean }) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [toolsOnly, setToolsOnly] = useState(false);
  const seq = useRef(0);

  const refresh = useCallback(() => {
    const mine = ++seq.current;
    loadAll(runId)
      .then((l) => {
        if (mine === seq.current) {
          setLines(l);
          setError("");
        }
      })
      .catch((e: unknown) => {
        if (mine === seq.current) setError(e instanceof Error ? e.message : String(e));
      });
  }, [runId]);

  useEffect(() => {
    setLines(null);
    refresh();
  }, [refresh]);

  // A running run's transcript grows: re-read it when the run's record changes (debounced).
  useEffect(() => {
    if (!live) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = on("foundry:run", (r) => {
      if (r.id !== runId) return;
      clearTimeout(t);
      t = setTimeout(refresh, 800);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [live, runId, refresh]);

  const rows = useMemo(() => (lines ? parseTranscript(lines) : []), [lines]);
  const shown = useMemo(() => {
    const f = filterRows(rows, query);
    return toolsOnly ? f.filter((r) => r.kind === "tool") : f;
  }, [rows, query, toolsOnly]);
  const text = () => transcriptToText(rows);

  if (error) return <Empty title="Couldn't read the transcript">{error}</Empty>;
  if (lines === null) return <Empty title="Reading the transcript…" />;

  return (
    <div className={styles.wrap}>
      <div className={styles.bar}>
        <TextField
          size="sm"
          icon="search"
          placeholder="Search the transcript"
          aria-label="Search the transcript"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          wrapperClassName={styles.search}
        />
        <button type="button" className={styles.toggle} aria-pressed={toolsOnly} onClick={() => setToolsOnly((v) => !v)} title="Show only tool calls">
          Tool calls
        </button>
        <span className={styles.count}>{shown.length === rows.length ? `${rows.length} entries` : `${shown.length} of ${rows.length}`}</span>
        <TextActions text={text} filename={`transcript-${runId}.txt`} what="transcript" disabled={rows.length === 0} />
      </div>
      <div className={styles.list} role="log" aria-label="Transcript">
        {shown.length === 0 ? <Empty title={rows.length === 0 ? "Nothing recorded yet" : "No entries match"} /> : shown.map((r) => <Row key={r.key} row={r} />)}
      </div>
    </div>
  );
}
