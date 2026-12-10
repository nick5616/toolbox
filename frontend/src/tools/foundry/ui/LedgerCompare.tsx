import { useMemo, useState } from "react";
import { Select } from "@/components/Select";
import type { FoundryLedgerRow, FoundryPlaybookVersion } from "@/lib/api";
import { Chip, Empty, duration, usd } from "./kit";
import { MIN_ITEMS, firstPassRate, pct, perItem, rowForVersion, tooFew, versionName } from "./ledgerLogic";
import styles from "./ledger.module.css";

interface Metric {
  label: string;
  value: (r: FoundryLedgerRow) => string;
}

const dash = (v: number | null, f: (n: number) => string) => (v === null ? "–" : f(v));

const METRICS: readonly Metric[] = [
  { label: "Items done", value: (r) => String(r.items) },
  { label: "Median cost", value: (r) => (r.items > 0 ? usd(r.medianUsd) : "–") },
  { label: "Median time", value: (r) => (r.items > 0 ? duration(r.medianWallMs) : "–") },
  { label: "First pass", value: (r) => pct(firstPassRate(r)) },
  { label: "Fix loops per item", value: (r) => dash(perItem(r.fixLoops, r), (n) => n.toFixed(1)) },
  { label: "Send-backs per item", value: (r) => dash(perItem(r.specSendBack + r.checkSendBack, r), (n) => n.toFixed(1)) },
  { label: "Cache share", value: (r) => pct(r.cacheShare) },
  { label: "Collisions per item", value: (r) => dash(perItem(r.collisions, r), (n) => n.toFixed(1)) },
];

function Side({ title, row }: { title: string; row: FoundryLedgerRow | undefined }) {
  return (
    <div className={styles.compareSide}>
      <h4 className={styles.compareTitle}>{title}</h4>
      {!row ? (
        <p className={styles.dim}>No runs under this version yet.</p>
      ) : (
        <>
          {tooFew(row) && (
            <Chip tone="sunstone" title={`Fewer than ${MIN_ITEMS} finished items: don't read much into these numbers`}>
              too few items
            </Chip>
          )}
          <dl className={styles.metrics}>
            {METRICS.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>{m.value(row)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

/** Two playbook versions side by side (SPEC §10.3). */
export function LedgerCompare({ versions, rows }: { versions: readonly FoundryPlaybookVersion[]; rows: readonly FoundryLedgerRow[] }) {
  const ordered = useMemo(() => [...versions].sort((a, b) => b.createdAt - a.createdAt), [versions]);
  const [a, setA] = useState<string>("");
  const [b, setB] = useState<string>("");
  if (ordered.length < 2) {
    return (
      <Empty title="Compare playbook versions">
        <p className={styles.dim}>Once the playbook has two versions (edit it, or accept a Scout proposal), you can set their results side by side here.</p>
      </Empty>
    );
  }
  const hashA = a || ordered[1]!.hash;
  const hashB = b || ordered[0]!.hash;
  const options = ordered.map((v) => ({ value: v.hash, label: versionName(v) }));
  const va = ordered.find((v) => v.hash === hashA);
  const vb = ordered.find((v) => v.hash === hashB);
  return (
    <section className={styles.compare} aria-label="Compare playbook versions">
      <div className={styles.comparePick}>
        <label className={styles.pickLabel}>
          <span>Version</span>
          <Select size="sm" aria-label="First version" value={hashA} options={options} onChange={setA} />
        </label>
        <span className={styles.vs} aria-hidden="true">
          vs
        </span>
        <label className={styles.pickLabel}>
          <span>Version</span>
          <Select size="sm" aria-label="Second version" value={hashB} options={options} onChange={setB} />
        </label>
      </div>
      <div className={styles.compareGrid}>
        <Side title={va ? versionName(va) : hashA.slice(0, 7)} row={rowForVersion(rows, hashA)} />
        <Side title={vb ? versionName(vb) : hashB.slice(0, 7)} row={rowForVersion(rows, hashB)} />
      </div>
    </section>
  );
}
