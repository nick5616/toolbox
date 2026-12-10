import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/Button";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { toast } from "@/components/toast";
import { FoundryService, type FoundryLedgerRow, type FoundryPlaybookVersion } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { Empty, Panel, duration, usd } from "./kit";
import { LedgerChart } from "./LedgerChart";
import { LedgerCompare } from "./LedgerCompare";
import { LedgerTable } from "./LedgerTable";
import { useLedger } from "./ledgerData";
import {
  GROUPS,
  RANGES,
  chartQuery,
  doneThisWeek,
  firstPassRate,
  pct,
  queryFor,
  sizeLabel,
  sortSizes,
  weeklySeries,
  type LedgerGroup,
  type LedgerRange,
} from "./ledgerLogic";
import styles from "./ledger.module.css";

function Tile({ label, value, sub, children }: { label: string; value?: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className={styles.tile}>
      <span className={styles.tileLabel}>{label}</span>
      {value !== undefined && <span className={styles.tileValue}>{value}</span>}
      {sub && <span className={styles.tileSub}>{sub}</span>}
      {children}
    </div>
  );
}

function SizeMedians({ rows }: { rows: readonly FoundryLedgerRow[] }) {
  const sized = sortSizes(rows).filter((r) => r.items > 0);
  if (sized.length === 0) return <span className={styles.tileSub}>Nothing finished in this range</span>;
  return (
    <ul className={styles.sizes}>
      {sized.map((r) => (
        <li key={r.key}>
          <span className={styles.sizeName}>{sizeLabel(r)}</span>
          <span>{usd(r.medianUsd)}</span>
          <span className={styles.dim}>{duration(r.medianWallMs)}</span>
          <span className={styles.dim}>{r.items} done</span>
        </li>
      ))}
    </ul>
  );
}

/** The Ledger (SPEC §10.3): what the factory spends and how well it does. */
export function LedgerScreen() {
  const [range, setRange] = useState<LedgerRange>("7d");
  const [group, setGroup] = useState<LedgerGroup>("day");
  const [now] = useState(() => Date.now());
  const [versions, setVersions] = useState<FoundryPlaybookVersion[]>([]);
  const [saving, setSaving] = useState(false);

  const main = useMemo(() => queryFor(range, group, now), [range, group, now]);
  const today = useMemo(() => queryFor("today", "day", now), [now]);
  const sizes = useMemo(() => queryFor(range, "size", now), [range, now]);
  const chart = useMemo(() => chartQuery(now), [now]);
  const byVersion = useMemo(() => queryFor("all", "playbook", now), [now]);

  const mainL = useLedger(main);
  const todayL = useLedger(today);
  const sizesL = useLedger(sizes);
  const chartL = useLedger(chart);
  const versionL = useLedger(byVersion);

  useEffect(() => {
    let live = true;
    FoundryService.Playbook().then(
      (p) => live && setVersions(p.versions ?? []),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const points = useMemo(() => weeklySeries(chartL.data?.rows ?? [], now), [chartL.data, now]);
  const groupLabel = GROUPS.find((g) => g.value === group)?.label ?? "Group";
  const totals = mainL.data?.totals;
  const todayCost = todayL.data?.totals.cost;

  const exportCsv = async () => {
    setSaving(true);
    try {
      const dest = await FoundryService.ExportLedgerCSV(main);
      if (dest) toast({ title: "Ledger saved", description: displayPath(dest), tone: "success" });
    } catch (e) {
      toast({ title: "Couldn't save the ledger", description: toAppError(e).message, tone: "danger" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <SegmentedControl size="sm" aria-label="Range" value={range} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} onChange={setRange} />
        <label className={styles.pickLabel}>
          <span>Group by</span>
          <Select size="sm" aria-label="Group by" value={group} options={GROUPS.map((g) => ({ value: g.value, label: g.label }))} onChange={setGroup} />
        </label>
        <span className={styles.grow} />
        <Button size="sm" icon="save" loading={saving} onClick={() => void exportCsv()}>
          Export CSV…
        </Button>
      </div>

      <div className={styles.scroll}>
        <section className={styles.tiles} aria-label="Headlines">
          <Tile
            label="Today's spend"
            value={todayCost ? usd(todayCost.usd) : "–"}
            sub={todayCost ? `plan ${usd(todayCost.planUsd)} · API ${usd(todayCost.apiUsd)}` : undefined}
          />
          <Tile label="Features done this week" value={chartL.data ? String(doneThisWeek(chartL.data.rows, now)) : "–"} sub="last 7 days" />
          <Tile label="Median per feature, by size">{sizesL.data ? <SizeMedians rows={sizesL.data.rows} /> : <span className={styles.tileSub}>–</span>}</Tile>
          <Tile
            label="First-pass rate"
            value={totals ? pct(firstPassRate(totals)) : "–"}
            sub={totals && totals.items > 0 ? `${totals.firstPass} of ${totals.items} done` : "no fix loop, no rework"}
          />
          <Tile label="Cache share" value={totals ? pct(totals.cacheShare) : "–"} sub="of input read from cache" />
        </section>

        <Panel className={styles.block} label="Cost per feature">
          <LedgerChart points={points} />
        </Panel>

        <Panel className={styles.block} label="Ledger">
          {mainL.error ? (
            <Empty title="Couldn't read the ledger">
              <p className={styles.dim}>{mainL.error}</p>
            </Empty>
          ) : !mainL.data ? (
            <p className={styles.dim} role="status">
              Loading…
            </p>
          ) : mainL.data.rows.length === 0 ? (
            <Empty title="Nothing in the ledger for this range">
              <p className={styles.dim}>Spend and results appear here once agents have run.</p>
            </Empty>
          ) : (
            <LedgerTable rows={mainL.data.rows} totals={mainL.data.totals} groupLabel={groupLabel} />
          )}
        </Panel>

        <Panel className={styles.block} label="Version compare">
          <h3 className={styles.h}>Playbook versions</h3>
          <LedgerCompare versions={versions} rows={versionL.data?.rows ?? []} />
        </Panel>
      </div>
    </div>
  );
}
