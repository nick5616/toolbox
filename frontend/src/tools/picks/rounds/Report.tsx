/**
 * The report (SPEC Phase 27 §4.6): which sets you liked most. Every number comes from Go (`PicksService.RoundsReport`);
 * this only draws it.
 */
import { memo, useEffect, useMemo, useState } from "react";
import { Banner, Button, SegmentedControl, useClickIn } from "@/components";
import { LibraryService, PicksService, type PicksExportResult, type PicksFunnelReport, type PicksSetReport } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useLazyThumb } from "@/lib/thumbs";
import { isActive, useJob } from "@/state/jobs";
import { panelDrawerId } from "@/workspace";
import { ResultRow } from "../../_kit/ResultRow";
import { copyPickNames, copyRoundsReport, flushSave, makeRoundsFolders, saveRoundsReport } from "../actions";
import { baseName } from "../logic";
import { replayRounds, rotOf, setsOf } from "../rounds";
import { usePicks } from "../store";
import { rotStyle } from "../wall/rotate";
import { Wall } from "../wall/Wall";
import styles from "./Report.module.css";

export type SortKey = "ranked" | "rate" | "picks" | "order";

/** "1 h 12 min", "7 min", "40 s". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The sets in the order asked: Go's ranking (liked most first), by like rate, by picks, or in shooting order. */
export function sortSets(r: PicksFunnelReport, by: SortKey): number[] {
  const n = r.sets?.length ?? 0;
  const idx = Array.from({ length: n }, (_, i) => i);
  const set = (i: number) => (r.sets as PicksSetReport[])[i] as PicksSetReport;
  if (by === "order") return idx;
  if (by === "ranked") return (r.ranked ?? idx).slice();
  const rank = new Map((r.ranked ?? idx).map((v, k) => [v, k]));
  return idx.sort((a, b) => {
    const d = by === "rate" ? set(b).likeRate - set(a).likeRate : set(b).picked - set(a).picked;
    return d !== 0 ? d : (rank.get(a) ?? 0) - (rank.get(b) ?? 0);
  });
}

/** An export job's result (the folders Make folders wrote); null when missing or malformed. */
export function parseExportResult(json: string | undefined): PicksExportResult | null {
  if (!json) return null;
  try {
    const r = JSON.parse(json) as PicksExportResult;
    return r && typeof r.folder === "string" && r.folder !== "" ? r : null;
  } catch {
    return null;
  }
}

export function headline(r: PicksFunnelReport): string {
  const total = r.total.toLocaleString();
  const time = r.activeMs > 0 ? ` ${duration(r.activeMs)} of deciding.` : "";
  const flow = `${r.liked1.toLocaleString()} liked in round 1, ${r.good.toLocaleString()} good enough, ${r.survived.toLocaleString()} went on to the final.`;
  if (r.finished) return `You picked ${r.picked} from ${total} in 4 rounds: ${flow}${time}`;
  return `So far you've picked ${r.picked} from ${total}: ${flow}${time}`;
}

function Timeline({ report }: { report: PicksFunnelReport }) {
  const sets = report.sets ?? [];
  const W = 1000;
  const H = 120;
  const pad = 14;
  const max = Math.max(0.0001, ...sets.map((s) => s.likeRate));
  const bw = sets.length > 0 ? W / sets.length : W;
  return (
    <svg className={styles.timeline} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Like rate of each set across the shoot" data-testid="timeline">
      {sets.map((s, i) => {
        const h = Math.max(2, (s.likeRate / max) * (H - pad * 2));
        const x = i * bw;
        const y = H - h;
        return (
          <g key={s.key} data-testid="timeline-set">
            <title>{`${s.name}: ${s.liked} of ${s.size} liked (${Math.round(s.likeRate * 100)} %), ${s.good} good enough, ${s.survived} went on, ${s.picked} ${s.picked === 1 ? "pick" : "picks"}`}</title>
            <rect className={styles.bar} x={x + 1} y={y} width={Math.max(1, bw - 2)} height={h} />
            {s.picked > 0 && <circle className={styles.dot} cx={x + bw / 2} cy={Math.max(6, y - 6)} r={Math.min(10, 3 + 2 * Math.sqrt(s.picked))} />}
          </g>
        );
      })}
    </svg>
  );
}

const Thumbs = memo(function Thumbs({ items }: { items: number[] }) {
  const doc = usePicks((s) => s.doc);
  if (!doc) return null;
  return (
    <span className={styles.thumbs}>
      {items.slice(0, 6).map((i) => (
        <ReportThumb key={i} path={doc.items[i]?.path ?? ""} rot={rotOf(doc, i)} />
      ))}
    </span>
  );
});

/** The thumbnail box (Report.module.css `.thumb`). */
const THUMB_W = 48;
const THUMB_H = 32;

function ReportThumb({ path, rot }: { path: string; rot: number }) {
  const [ref, src] = useLazyThumb<HTMLSpanElement>(path, 384);
  return (
    <span ref={ref} className={styles.thumb} data-tip={baseName(path)}>
      {src ? <img src={src} alt="" draggable={false} style={rotStyle(rot, THUMB_W, THUMB_H)} /> : null}
    </span>
  );
}

export function Report() {
  const id = usePicks((s) => s.id);
  const doc = usePicks((s) => s.doc);
  const finished = doc?.funnel?.finished ?? 0;
  const events = doc?.funnel?.events.length ?? 0;
  const [report, setReport] = useState<PicksFunnelReport | null>(null);
  const [error, setError] = useState("");
  const [by, setBy] = useState<SortKey>("ranked");
  const [open, setOpen] = useState<number | null>(null);
  const [jobId, setJobId] = useState("");
  const job = useJob(jobId);
  const [foldersJobId, setFoldersJobId] = useState("");
  const foldersJob = useJob(foldersJobId);
  const { open: openPanel } = useClickIn();

  useEffect(() => {
    let live = true;
    void (async () => {
      await flushSave();
      try {
        const r = await PicksService.RoundsReport(id);
        if (live) {
          setReport(r);
          setError("");
        }
      } catch (e) {
        if (live) setError(toAppError(e).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [id, finished, events]);

  const order = useMemo(() => (report ? sortSets(report, by) : []), [report, by]);
  const st = useMemo(() => (doc ? replayRounds(doc) : null), [doc?.funnel, doc?.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const openItems = useMemo(() => {
    if (open === null || !doc || !report) return [];
    return setsOf(doc, report.chunks).find((s) => s.key === open)?.items ?? [];
  }, [open, doc, report]);

  useEffect(() => {
    if (open === null) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(null);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [open]);

  if (error && !report) {
    return (
      <div className={styles.report} data-testid="report">
        <Banner tone="danger" title="Couldn't make the report">
          {error}
        </Banner>
      </div>
    );
  }
  if (!report || !doc) {
    return (
      <div className={styles.report} data-testid="report">
        <div className={styles.muted}>Working out your report…</div>
      </div>
    );
  }
  const sets = report.sets ?? [];
  const active = !!job && isActive(job);
  const saved = job && !active ? (job.outputs ?? []) : [];
  const picks = report.picks ?? [];
  const names = picks.join("\n");
  const collections = report.collections ?? [];
  const foldersActive = !!foldersJob && isActive(foldersJob);
  const foldersResult = foldersJob && !foldersActive && !foldersJob.error ? parseExportResult(foldersJob.resultJson) : null;
  const written = foldersResult?.collections ?? [];
  return (
    <div className={styles.report} data-testid="report">
      <h2 className={styles.headline} data-testid="headline">
        {headline(report)}
      </h2>
      <section className={styles.section} data-testid="names">
        <div className={styles.namesHead}>
          <div className={styles.sectionTitle}>{`Your ${picks.length} ${picks.length === 1 ? "pick" : "picks"}`}</div>
          {picks.length > 0 && (
            <Button size="sm" variant="secondary" icon="copy" data-tip="Copy the names, one per line" onClick={() => void copyPickNames(names)}>
              Copy names
            </Button>
          )}
        </div>
        {picks.length === 0 ? (
          <div className={styles.muted}>No picks yet: like photos in the final and their names show up here.</div>
        ) : (
          <>
            {!report.finished && <div className={styles.muted}>These are the final's likes so far; Finish makes them your picks.</div>}
            <pre className={styles.names} data-testid="names-box" tabIndex={0} aria-label="Names of your picks">
              {names}
            </pre>
          </>
        )}
      </section>
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="primary"
          icon="save"
          loading={active}
          onClick={async () => {
            setJobId(await saveRoundsReport());
          }}
          data-tip="Write the report (.md and .csv) to the Picks folder of your library"
        >
          Save report
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon="folder"
          loading={foldersActive}
          onClick={async () => {
            setFoldersJobId(await makeRoundsFolders());
          }}
          data-tip="Copy your photos into folders: your picks, close calls, finalists and more, with the report"
        >
          Make folders
        </Button>
        <Button size="sm" variant="secondary" icon="copy" data-tip="Copy the report as Markdown" onClick={() => void copyRoundsReport()}>
          Copy
        </Button>
        <Button size="sm" variant="secondary" icon="send" data-tip="Send the list, the sheet and copies of the pictures" onClick={() => openPanel(panelDrawerId("export"))}>
          Export picks…
        </Button>
      </div>
      {saved.length > 0 && (
        <div className={styles.saved} data-testid="report-saved">
          {saved.map((o) => (
            <ResultRow key={o.id} path={o.path} outputId={o.id} name={o.name} sizeBytes={o.sizeBytes} at={o.createdAt} moduleId="picks" icon={o.path.endsWith(".csv") ? "table" : "file-text"} />
          ))}
        </div>
      )}
      {job && !active && job.error && (
        <Banner tone="danger" title="Couldn't save the report">
          {job.error}
        </Banner>
      )}
      {foldersJob && !foldersActive && foldersJob.error && (
        <Banner tone="danger" title="Couldn't make the folders">
          {foldersJob.error}
        </Banner>
      )}
      {foldersResult ? (
        <div className={styles.saved} data-testid="folders-made">
          <ResultRow path={foldersResult.folder} name={foldersResult.folder.split(/[\\/]/).filter(Boolean).pop() ?? foldersResult.folder} icon="folder" moduleId="picks" meta="Parent folder" />
          <ul className={styles.folderList}>
            {written.map((c) => (
              <li key={c.folder} className={styles.folderRow} data-testid="folder-made">
                <span className={styles.folderName}>{c.name}</span>
                <span className={styles.folderCount}>{c.count}</span>
                <Button size="sm" variant="ghost" icon="folder-open" data-tip={`Show ${c.name} in its folder`} onClick={() => void LibraryService.RevealPath(c.folder)}>
                  Reveal
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        collections.length > 0 &&
        !foldersActive && (
          <div className={styles.legend} data-testid="folders-preview">
            Make folders copies your photos into:
            <ul className={styles.folderList}>
              {collections.map((c) => (
                <li key={c.folder} className={styles.folderRow} data-tip={c.about}>
                  <span className={styles.folderName}>{c.folder}</span>
                  <span className={styles.folderCount}>{c.count}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      <section className={styles.section}>
        <div className={styles.sectionTitle}>The shoot, set by set</div>
        <Timeline report={report} />
        <div className={styles.legend}>
          Bar: how much of the set you liked in round 1. Dot: its final picks.
        </div>
      </section>

      {(report.findings ?? []).length > 0 && (
        <section className={styles.section}>
          <div className={styles.sectionTitle}>What stands out</div>
          <ul className={styles.findings} data-testid="findings">
            {(report.findings ?? []).map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.tableHead}>
          <div className={styles.sectionTitle}>{report.chunks ? "Chunks" : "Sets"}</div>
          <SegmentedControl
            size="sm"
            aria-label="Sort the sets"
            value={by}
            onChange={(v) => setBy(v as SortKey)}
            options={[
              { value: "ranked", label: "Liked most", tip: "Picks × 9 + went on × 3 + good enough × 2 + liked; ties by like rate, then shooting order" },
              { value: "rate", label: "Like rate" },
              { value: "picks", label: "Picks" },
              { value: "order", label: "Shooting order" },
            ]}
          />
        </div>
        {report.chunks && <div className={styles.muted}>These are plain chunks of 30 photos in shooting order, not setups.</div>}
        <table className={styles.table} data-testid="sets-table">
          <thead>
            <tr>
              <th>Set</th>
              <th>Photos</th>
              <th>Liked</th>
              <th>Good enough</th>
              <th>Went on</th>
              <th>Picks</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {order.map((i) => {
              const s = sets[i];
              if (!s) return null;
              return (
                <tr key={s.key} className={styles.row} tabIndex={0} onClick={() => setOpen(s.key)} onKeyDown={(e) => e.key === "Enter" && setOpen(s.key)} data-tip="Look at this set's photos with your marks">
                  <td className={styles.setName}>{s.name}</td>
                  <td className={styles.muted}>
                    {s.first}–{s.last}
                  </td>
                  <td>
                    {s.liked} <span className={styles.muted}>({Math.round(s.likeRate * 100)} %)</span>
                  </td>
                  <td>{s.good}</td>
                  <td>{s.survived}</td>
                  <td>{s.picked}</td>
                  <td>
                    <Thumbs items={s.thumbs ?? []} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {open !== null && st && (
        <div className={styles.overlay} role="dialog" aria-label="This set's photos">
          <div className={styles.overlayBar}>
            <span>{sets.find((s) => s.key === open)?.name} (look only)</span>
            <Button size="sm" variant="ghost" icon="x" onClick={() => setOpen(null)}>
              Close
            </Button>
          </div>
          <div className={styles.overlayWall}>
            <Wall items={openItems} doc={doc} marks={(i) => (st.v1[i] ?? 0) as -1 | 0 | 1} mode="like" rows={3} readOnly keysOff onVote={() => undefined} />
          </div>
        </div>
      )}
    </div>
  );
}
