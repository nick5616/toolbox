import { useEffect, useMemo, useRef, useState } from "react";
import { Banner, Button, Field, Stepper, Switch, TextArea, TextField } from "@/components";
import { PicksService, type PicksExportOptions } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import { isActive, useJob } from "@/state/jobs";
import { ResultRow } from "../_kit/ResultRow";
import { copyList, exportPicks, regroup, saveListAs } from "./actions";
import { MAX_NOTE, PICKED, SUGGESTED, baseName, counter, pickedCount, setupLabel, setupRows } from "./logic";
import { questionsLeft } from "./rank";
import { RankChooser } from "./ThisOrThis";
import { rankRun, usePicks } from "./store";
import { Thumb } from "./Thumb";
import styles from "./Picks.module.css";

// ---- Sets ----

const SET_THUMBS = 5;

/** One row per setup: "Setup 3 · 112 pictures · 2 picked", a few thumbnails; click opens the loupe there. */
export function SetsPanel() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const rows = useMemo(() => (doc ? setupRows(doc) : []), [doc]);
  if (!doc) return null;
  const grouped = doc.analyzed > 0;
  const similarity = doc.signals.includes("similarity");
  return (
    <div className={styles.panel} data-testid="sets-panel">
      {!grouped && <div className={styles.hint}>Grouping the pictures… they're listed in the order you added them.</div>}
      {grouped && !similarity && <div className={styles.hint}>Better grouping with the Smart search model (install it in Packs).</div>}
      {rows.map((r) => {
        const here = doc.items[cursor]?.setup === r.id || (r.id === -1 && !grouped);
        const shown = [...r.items.filter((i) => doc.items[i]?.state === PICKED), ...r.items.filter((i) => doc.items[i]?.state !== PICKED)].slice(0, SET_THUMBS);
        return (
          <button key={r.id} type="button" className={styles.setupRow} data-current={here ? "" : undefined} aria-label={setupLabel(r)} data-tip="Open the first undecided picture of this setup" onClick={() => usePicks.getState().goSetup(r.id)}>
            <span className={styles.setupName}>{setupLabel(r)}</span>
            <span className={styles.thumbs}>
              {shown.map((i) => {
                const it = doc.items[i];
                return it ? <Thumb key={i} item={it} size={44} /> : null;
              })}
            </span>
          </button>
        );
      })}
      {grouped && (
        <div className={styles.actions}>
          <Button size="sm" variant="ghost" icon="refresh-cw" data-tip="Group the pictures again" onClick={() => void regroup()}>
            Regroup
          </Button>
        </div>
      )}
    </div>
  );
}

// ---- Picks ----

/** The picked list (and pending suggestions) with notes; click shows a picture in the loupe. */
export function PicksListPanel() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const picks = useMemo(() => (doc ? doc.items.map((it, i) => ({ it, i })).filter((x) => x.it.state === PICKED) : []), [doc]);
  const suggested = useMemo(() => (doc ? doc.items.map((it, i) => ({ it, i })).filter((x) => x.it.state === SUGGESTED) : []), [doc]);
  if (!doc) return null;
  const c = counter(doc);
  const row = (it: (typeof picks)[number]["it"], i: number) => (
    <button key={i} type="button" className={styles.row} data-current={i === cursor ? "" : undefined} aria-label={it.camera || baseName(it.path)} onClick={() => usePicks.setState({ cursor: i, mode: "loupe", noting: false })}>
      <span className={styles.rowName}>
        {it.camera || baseName(it.path)}
        {it.note && <span className={styles.rowNote}> — {it.note}</span>}
      </span>
      {it.stars > 0 && <span className={styles.stars}>{"★".repeat(it.stars)}</span>}
    </button>
  );
  return (
    <div className={styles.panel} data-testid="picks-panel">
      <div className={styles.sectionTitle}>{c.label}</div>
      {picks.length === 0 && <div className={styles.hint}>Nothing picked yet. P picks and X rejects, then the next undecided picture comes up; Ctrl+Z takes one back.</div>}
      {picks.map((x) => row(x.it, x.i))}
      {suggested.length > 0 && (
        <>
          <div className={styles.sectionTitle}>Suggested ({suggested.length})</div>
          {suggested.map((x) => row(x.it, x.i))}
          <div className={styles.actions}>
            <Button size="sm" variant="secondary" icon="check-check" onClick={() => usePicks.getState().acceptAll()}>
              Accept all
            </Button>
            <Button size="sm" variant="ghost" onClick={() => usePicks.getState().dismissSuggestions()}>
              Clear suggestions
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ---- Ranking ----

const RANK_ROW = 40;

/** "This or this?": start or carry on ranking, pick the top N, and the ranking itself (best first). */
export function RankingPanel() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const [top, setTop] = useState(0);
  const [sure, setSure] = useState(false);
  const sureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (sureTimer.current) clearTimeout(sureTimer.current);
    },
    [],
  );
  if (!doc) return null;
  const s = usePicks.getState();
  const rank = doc.rank;
  const total = doc.items.length;
  if (!rank) {
    return (
      <div className={styles.panel} data-testid="ranking-panel">
        <div className={styles.hint}>
          Rank the pictures by answering "This or this?". Each new picture meets only a few of the others ({Math.max(1, Math.round(Math.log2(total + 1)))} or so), fewer when your picks, rejects and stars already say
          where it goes. Stop whenever you like; every answer is kept.
        </div>
        <RankChooser compact />
      </div>
    );
  }
  const ranked = rank.ranked;
  const left = questionsLeft(rankRun(rank), rank.order.length);
  const done = left === 0;
  const height = size.height || 400;
  const first = Math.max(0, Math.floor(top / RANK_ROW) - 2);
  const last = Math.min(ranked.length - 1, Math.ceil((top + height) / RANK_ROW) + 2);
  const rows = [];
  for (let k = first; k <= last; k++) {
    const i = ranked[k] as number;
    const it = doc.items[i];
    if (!it) continue;
    rows.push(
      <button
        key={i}
        type="button"
        className={`${styles.row} ${styles.rankRow}`}
        style={{ top: k * RANK_ROW, height: RANK_ROW }}
        data-current={i === cursor ? "" : undefined}
        aria-label={`#${k + 1} ${it.camera || baseName(it.path)}`}
        onClick={() => usePicks.setState({ cursor: i, mode: "loupe", noting: false })}
      >
        <span className={styles.rankNum}>#{(k + 1).toLocaleString("en-US")}</span>
        <Thumb item={it} size={32} />
        <span className={styles.rowName}>{it.camera || baseName(it.path)}</span>
        {it.stars > 0 && <span className={styles.stars}>{"★".repeat(it.stars)}</span>}
      </button>,
    );
  }
  const n = (x: number) => x.toLocaleString("en-US");
  return (
    <div className={styles.panel} data-testid="ranking-panel">
      <div className={styles.sectionTitle}>
        {done ? `All ${n(ranked.length)} ranked` : `${n(ranked.length)} of ${n(total)} ranked · about ${n(left)} questions left`}
        {rank.exact > 0 && rank.exact < total ? ` · top ${n(rank.exact)} exact` : ""}
      </div>
      <div className={styles.actions}>
        {!done && (
          <Button size="sm" variant="primary" icon="list-ordered" kbd="R" onClick={() => s.startRank()}>
            {rank.answers.length > 0 ? "Keep ranking" : "Start ranking"}
          </Button>
        )}
        <Button
          size="sm"
          variant={done ? "primary" : "secondary"}
          icon="check-check"
          aria-disabled={ranked.length === 0 || undefined}
          data-tip={
            done
              ? `Your top ${doc.target} become your picks; picks below them become "not this one"`
              : `The top ${doc.target} of the ${n(ranked.length)} ranked so far become picks; pictures not ranked yet stay as they are`
          }
          onClick={() => ranked.length > 0 && s.pickTopRanked(doc.target)}
        >
          Pick the top {doc.target}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-tip={sure ? "Click again to throw every answer away" : "Throw the ranking away and start again"}
          onClick={() => {
            if (sure) {
              setSure(false);
              s.resetRank();
              return;
            }
            setSure(true);
            if (sureTimer.current) clearTimeout(sureTimer.current);
            sureTimer.current = setTimeout(() => setSure(false), 4000);
          }}
        >
          {sure ? "Sure? Start over" : "Start over"}
        </Button>
      </div>
      <div className={styles.rankList} ref={setEl} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="ranking-list">
        <div style={{ position: "relative", height: ranked.length * RANK_ROW }}>{rows}</div>
      </div>
    </div>
  );
}

// ---- Notes ----

export function NotesPanel() {
  const note = usePicks((s) => s.doc?.note ?? "");
  const target = usePicks((s) => s.doc?.target ?? 20);
  const has = usePicks((s) => !!s.doc);
  if (!has) return null;
  return (
    <div className={styles.panel} data-testid="notes-panel">
      <Field label="Note for the photographer" hint={`${note.length}/${MAX_NOTE}`}>
        {(c) => <TextArea {...c} value={note} minRows={4} maxLength={MAX_NOTE} placeholder="Anything that goes for the whole set" onChange={(e) => usePicks.getState().sessionNote(e.target.value)} />}
      </Field>
      <Field label="How many edits does your package include?">
        {(c) => <Stepper {...c} value={target} min={1} max={500} aria-label="Edits in the package" onChange={(n) => usePicks.getState().setTarget(n)} />}
      </Field>
    </div>
  );
}

// ---- Export ----

const DEFAULT_EXPORT: Omit<PicksExportOptions, "projectId"> = { list: true, sheet: true, copies: false, folder: "" };

/** "Send to the photographer": the list (Copy, Save as…), the picks sheet PDF, copies of the pictures. */
export function ExportPanel() {
  const doc = usePicks((s) => s.doc);
  const jobId = usePicks((s) => s.exportJobId);
  const job = useJob(jobId);
  const [opts, setOpts] = useState(DEFAULT_EXPORT);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    PicksService.DefaultExport()
      .then((d) => live && setOpts({ list: d.list, sheet: d.sheet, copies: d.copies, folder: "" }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!doc) return null;
  const n = pickedCount(doc);
  const why = n === 0 ? "Pick some pictures first" : !opts.list && !opts.sheet && !opts.copies ? "Choose what to send" : "";
  const active = !!job && isActive(job);
  return (
    <div className={styles.panel} data-testid="export-panel">
      {n !== doc.target && n > 0 && (
        <Banner tone="info">
          {n} picked of {doc.target}. You can still send the list.
        </Banner>
      )}
      <div className={styles.section}>
        <div className={styles.sectionTitle}>The list</div>
        <div className={styles.actions}>
          <Button size="sm" variant="secondary" icon="copy" aria-disabled={n === 0 || undefined} data-tip="Copy the file names and notes to the clipboard" onClick={() => n > 0 && void copyList()}>
            Copy list
          </Button>
          <Button size="sm" variant="secondary" icon="download" aria-disabled={n === 0 || undefined} data-tip="Save the list as a text file wherever you like" onClick={() => n > 0 && void saveListAs()}>
            Save list as…
          </Button>
        </div>
      </div>
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Send</div>
        <Switch checked={opts.list} onChange={(list) => setOpts({ ...opts, list })} label="List (picks.txt and picks.csv)" tip="The camera file names, one per line, with your notes" />
        <Switch checked={opts.sheet} onChange={(sheet) => setOpts({ ...opts, sheet })} label="Picks sheet (PDF)" tip="The picks in a grid, captioned with file names and notes" />
        <Switch checked={opts.copies} onChange={(copies) => setOpts({ ...opts, copies })} label="Copy the pictures" tip="Copies of the picked proofs, named by camera file name" />
        <Field label="Folder name" hint="Inside Picks in your library; empty uses the session name">
          {(c) => <TextField {...c} value={opts.folder} placeholder={doc.name} onChange={(e) => setOpts({ ...opts, folder: e.target.value })} />}
        </Field>
        <Button
          variant="primary"
          icon="send"
          loading={busy || active}
          aria-disabled={!!why || undefined}
          data-tip={why || "Write the files to the Picks folder of your library"}
          onClick={async () => {
            if (why) return;
            setBusy(true);
            await exportPicks(opts);
            setBusy(false);
          }}
        >
          Send to the photographer
        </Button>
      </div>
      {job && !active && (job.outputs?.length ?? 0) > 0 && (
        <div className={styles.section} data-testid="export-results">
          <div className={styles.sectionTitle}>Saved to Picks</div>
          {job.outputs.map((o) => (
            <ResultRow key={o.id} path={o.path} outputId={o.id} name={o.name} sizeBytes={o.sizeBytes} at={o.createdAt} moduleId="picks" icon={o.path.endsWith(".pdf") ? "file-text" : o.path.endsWith(".csv") ? "table" : "file-text"} />
          ))}
        </div>
      )}
      {job && !active && job.error && <Banner tone="danger" title="Couldn't export">{job.error}</Banner>}
    </div>
  );
}
