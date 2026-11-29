import { useEffect, useMemo, useState } from "react";
import { Banner, Button, Field, Stepper, Switch, TextArea, TextField } from "@/components";
import { PicksService, type PicksExportOptions } from "@/lib/api";
import { isActive, useJob } from "@/state/jobs";
import { ResultRow } from "../_kit/ResultRow";
import { copyList, exportPicks, regroup, saveListAs } from "./actions";
import { MAX_NOTE, PICKED, SUGGESTED, baseName, counter, pickedCount, setupLabel, setupRows } from "./logic";
import { usePicks } from "./store";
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
