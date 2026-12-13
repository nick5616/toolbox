import { useEffect, useMemo, useRef, useState } from "react";
import { Banner, Button, Field, Icon, IconButton, SegmentedControl, Stepper, Switch, TextArea, TextField } from "@/components";
import { PicksService, type PicksExportOptions } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import { isActive, useJob } from "@/state/jobs";
import { ResultRow } from "../_kit/ResultRow";
import { copyList, exportPicks, regroup, saveListAs } from "./actions";
import { MAX_NOTE, PICKED, SUGGESTED, baseName, counter, pickedCount, setupLabel, setupRows } from "./logic";
import type { Doc } from "./logic";
import { UpscalePicks, upscaleChoices } from "./Upscale";
import { groupName, isDone, liveRank, mergeTotal, questionsLeft, setupProgress } from "./rank";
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
          <button
            key={r.id}
            type="button"
            className={styles.setupRow}
            data-current={here ? "" : undefined}
            aria-label={setupLabel(r)}
            data-tip="Open the first undecided picture of this setup"
            onClick={() => usePicks.getState().goSetup(r.id)}
          >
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
    <button
      key={i}
      type="button"
      className={styles.row}
      data-current={i === cursor ? "" : undefined}
      aria-label={it.camera || baseName(it.path)}
      onClick={() => usePicks.setState({ cursor: i, mode: "loupe", noting: false })}
    >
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

type RankRowEntry = { kind: "head"; g: number } | { kind: "item"; i: number; k: number; g: number };

/** "This or this?": start or carry on ranking, pick the top N, and the ranking itself (overall, or setup by setup). */
export function RankingPanel() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const [top, setTop] = useState(0);
  const [sure, setSure] = useState(false);
  const [view, setView] = useState<"overall" | "setups" | null>(null);
  const sureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (sureTimer.current) clearTimeout(sureTimer.current);
    },
    [],
  );
  if (!doc) return null;
  const s = usePicks.getState();
  const rank = liveRank(doc.rank);
  const total = doc.items.length;
  if (!rank) {
    return (
      <div className={styles.panel} data-testid="ranking-panel">
        <div className={styles.hint}>
          Rank the pictures by answering "This or this?": first within each setup, then each setup's best against the others. Each new picture meets only a few of the others, fewer when your picks,
          rejects and stars already say where it goes. Stop whenever you like; every answer is kept.
        </div>
        <RankChooser compact />
        <div className={styles.actions}>
          <Button size="sm" variant="secondary" icon="rows-3" kbd="L" data-tip="Put the pictures in your own order by dragging them, without ranking" onClick={() => s.startLineup()}>
            Open in Lineup
          </Button>
        </div>
      </div>
    );
  }
  const n = (x: number) => x.toLocaleString("en-US");
  const run = rankRun(rank);
  const left = questionsLeft(run, rank);
  const done = isDone(run);
  const grouped = rank.groups.length > 1;
  const across = rank.ranked.length;
  const inSetups = rank.inGroup.reduce((t, g) => t + g.length, 0);
  const progressOf = setupProgress(run, rank);
  const shown = view ?? (across > 0 || !grouped ? "overall" : "setups");
  const groupOf = new Map<number, number>();
  rank.groups.forEach((g, gi) => g.forEach((i) => groupOf.set(i, gi)));
  const entries: RankRowEntry[] = [];
  // One group: its own ranking is the whole ranking (the merge only copies its exact top).
  if (shown === "overall") (grouped ? rank.ranked : (rank.inGroup[0] ?? [])).forEach((i, k) => entries.push({ kind: "item", i, k, g: groupOf.get(i) ?? -1 }));
  else
    rank.groups.forEach((_, g) => {
      entries.push({ kind: "head", g });
      (rank.inGroup[g] ?? []).forEach((i, k) => entries.push({ kind: "item", i, k, g }));
    });
  const height = size.height || 400;
  const first = Math.max(0, Math.floor(top / RANK_ROW) - 2);
  const last = Math.min(entries.length - 1, Math.ceil((top + height) / RANK_ROW) + 2);
  const rows = [];
  for (let r = first; r <= last; r++) {
    const e = entries[r];
    if (!e) continue;
    if (e.kind === "head") {
      const g = rank.groups[e.g] ?? [];
      rows.push(
        <div key={`h${e.g}`} className={styles.rankHeader} style={{ top: r * RANK_ROW, height: RANK_ROW }} data-testid="ranking-setup">
          <span>
            {groupName(doc, rank, e.g)} · {n((rank.inGroup[e.g] ?? []).length)} of {n(g.length)} ranked
          </span>
          <span className={styles.rankHeaderBar} aria-hidden>
            <span style={{ width: `${g.length > 0 ? ((rank.inGroup[e.g] ?? []).length / g.length) * 100 : 0}%` }} />
          </span>
          {progressOf[e.g]?.done ? (
            <span data-testid="ranking-setup-done" data-tip="This setup is ranked" aria-label="Ranked">
              <Icon name="check" size={14} />
            </span>
          ) : (
            !done &&
            run.stage !== "merge" && (
              <IconButton icon="list-ordered" size="sm" label={`Rank ${groupName(doc, rank, e.g)}`} data-tip="Rank this setup now" onClick={() => usePicks.getState().rankSetup(e.g)} />
            )
          )}
        </div>,
      );
      continue;
    }
    const it = doc.items[e.i];
    if (!it) continue;
    rows.push(
      <button
        key={e.i}
        type="button"
        className={`${styles.row} ${styles.rankRow}`}
        style={{ top: r * RANK_ROW, height: RANK_ROW }}
        data-current={e.i === cursor ? "" : undefined}
        aria-label={`#${e.k + 1} ${it.camera || baseName(it.path)}`}
        onClick={() => usePicks.setState({ cursor: e.i, mode: "loupe", noting: false })}
      >
        <span className={styles.rankNum}>#{n(e.k + 1)}</span>
        <Thumb item={it} size={32} />
        <span className={styles.rowName}>{it.camera || baseName(it.path)}</span>
        {it.stars > 0 && <span className={styles.stars}>{"★".repeat(it.stars)}</span>}
        {shown === "overall" && grouped && e.g >= 0 && <span className={styles.rankSetup}>{groupName(doc, rank, e.g)}</span>}
      </button>,
    );
  }
  const status = done
    ? grouped
      ? `All ranked: ${n(rank.groups.length)} setups, then ${n(across)} across them`
      : `All ${n(inSetups)} ranked`
    : run.stage === "merge"
      ? `Setups ranked · ${n(across)} of ${n(mergeTotal(rank))} across setups · about ${n(left)} questions left`
      : `${n(inSetups)} of ${n(total)} ranked${grouped ? " in their setups" : ""} · about ${n(left)} questions left`;
  return (
    <div className={styles.panel} data-testid="ranking-panel">
      <div className={styles.sectionTitle}>
        {status}
        {rank.exact > 0 ? (grouped ? ` · best ${n(rank.exact)} of each setup exact` : ` · top ${n(rank.exact)} exact`) : ""}
        {run.carried > 0 ? ` · ${n(run.carried)} placed from earlier answers` : ""}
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
          aria-disabled={across === 0 || undefined}
          data-tip={
            across === 0
              ? "Rank the setups first; the top comes from their best against each other"
              : done
                ? `Your top ${doc.target} become your picks; picks below them become "not this one"`
                : `The top ${doc.target} of the ${n(across)} ranked across setups so far become picks; pictures not ranked there yet stay as they are`
          }
          onClick={() => across > 0 && s.pickTopRanked(doc.target)}
        >
          Pick the top {doc.target}
        </Button>
        {grouped && (
          <Button
            size="sm"
            variant="secondary"
            icon="layers"
            aria-disabled={inSetups === 0 || undefined}
            data-tip='The #1 of every ranked setup becomes a pick; picks below it in its setup become "not this one"'
            onClick={() => inSetups > 0 && s.pickBestOfEachSetup(1)}
          >
            Best of each setup
          </Button>
        )}
        <Button size="sm" variant="secondary" icon="rows-3" kbd="L" data-tip="Your order: drag pictures anywhere; the exports follow it" onClick={() => s.startLineup()}>
          Open in Lineup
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
      {grouped && (
        <SegmentedControl
          size="sm"
          aria-label="Show the ranking"
          value={shown}
          onChange={(v) => {
            setView(v);
            setTop(0);
            if (el) el.scrollTop = 0;
          }}
          options={[
            { value: "overall", label: "Across setups", tip: "The ranking across setups, best first" },
            { value: "setups", label: "By setup", tip: "Each setup's own ranking" },
          ]}
        />
      )}
      <div className={styles.rankList} ref={setEl} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="ranking-list">
        {entries.length === 0 && shown === "overall" && grouped && <div className={styles.hint}>Nothing ranked across setups yet: each setup is ranked on its own first.</div>}
        <div style={{ position: "relative", height: entries.length * RANK_ROW }}>{rows}</div>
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

const DEFAULT_EXPORT: Omit<PicksExportOptions, "projectId"> = { list: true, sheet: true, copies: false, report: false, collections: false, folder: "" };

/** "Upscale": Picks, Favorites or one of your labels, opened in the Upscaler right here. */
function UpscaleSection({ doc }: { doc: Doc }) {
  const [choice, setChoice] = useState("picks");
  const choices = useMemo(() => upscaleChoices(doc), [doc]);
  const cur = choices.find((c) => c.value === choice) ?? choices[0];
  return (
    <div className={styles.section} data-testid="upscale-section">
      <div className={styles.sectionTitle}>Upscale</div>
      <SegmentedControl
        size="sm"
        aria-label="What to upscale"
        value={cur?.value ?? "picks"}
        onChange={setChoice}
        options={choices.map((c) => ({ value: c.value, label: `${c.label} ${c.items.length}`, tip: `${c.items.length} ${c.items.length === 1 ? "picture" : "pictures"}` }))}
      />
      <UpscalePicks items={cur?.items ?? []} variant="row" />
      <div className={styles.hint}>Upscaled copies go to Upscaled in your Library; the originals are never changed.</div>
    </div>
  );
}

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
      .then((d) => live && setOpts({ list: d.list, sheet: d.sheet, copies: d.copies, report: false, collections: false, folder: "" }))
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
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            aria-disabled={n === 0 || undefined}
            data-tip="Save the list as a text file wherever you like"
            onClick={() => n > 0 && void saveListAs()}
          >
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
      <UpscaleSection doc={doc} />
      {job && !active && (job.outputs?.length ?? 0) > 0 && (
        <div className={styles.section} data-testid="export-results">
          <div className={styles.sectionTitle}>Saved to Picks</div>
          {job.outputs.map((o) => (
            <ResultRow
              key={o.id}
              path={o.path}
              outputId={o.id}
              name={o.name}
              sizeBytes={o.sizeBytes}
              at={o.createdAt}
              moduleId="picks"
              icon={o.path.endsWith(".pdf") ? "file-text" : o.path.endsWith(".csv") ? "table" : "file-text"}
            />
          ))}
        </div>
      )}
      {job && !active && job.error && (
        <Banner tone="danger" title="Couldn't export">
          {job.error}
        </Banner>
      )}
    </div>
  );
}
