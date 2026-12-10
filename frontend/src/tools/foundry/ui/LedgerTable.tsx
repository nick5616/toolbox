import type { FoundryLedgerRow } from "@/lib/api";
import { duration, tokens, usd } from "./kit";
import { firstPassRate, pct } from "./ledgerLogic";
import styles from "./ledger.module.css";

interface Col {
  id: string;
  label: string;
  tip?: string;
  cell: (r: FoundryLedgerRow) => string;
}

/** Every LedgerRow measurement, one column each. */
export const LEDGER_COLUMNS: readonly Col[] = [
  { id: "usd", label: "Cost", tip: "As reported by the CLI; on a subscription it is notional", cell: (r) => usd(r.cost.usd) },
  { id: "plan", label: "Plan", tip: "The part that ran on your subscription (notional)", cell: (r) => usd(r.cost.planUsd) },
  { id: "api", label: "API", tip: "The part billed to your API key (real money)", cell: (r) => usd(r.cost.apiUsd) },
  { id: "in", label: "In", tip: "Input tokens", cell: (r) => tokens(r.cost.inTokens) },
  { id: "out", label: "Out", tip: "Output tokens", cell: (r) => tokens(r.cost.outTokens) },
  { id: "cr", label: "Cache read", cell: (r) => tokens(r.cost.cacheRead) },
  { id: "cw", label: "Cache write", cell: (r) => tokens(r.cost.cacheWrite) },
  { id: "share", label: "Cache share", tip: "Cache reads as a share of all input", cell: (r) => pct(r.cacheShare) },
  { id: "wall", label: "Time", tip: "Wall-clock time of the runs", cell: (r) => duration(r.cost.wallMs) },
  { id: "runs", label: "Runs", cell: (r) => String(r.cost.runs) },
  { id: "items", label: "Done", tip: "Items finished", cell: (r) => String(r.items) },
  { id: "fp", label: "First pass", tip: "Finished with no fix loop and no rework", cell: (r) => (r.items > 0 ? `${r.firstPass} (${pct(firstPassRate(r))})` : "–") },
  { id: "fix", label: "Fix loops", cell: (r) => String(r.fixLoops) },
  { id: "sb", label: "Spec send-backs", cell: (r) => String(r.specSendBack) },
  { id: "cb", label: "Check send-backs", cell: (r) => String(r.checkSendBack) },
  { id: "col", label: "Collisions", tip: "Times an agent hit a file another item held", cell: (r) => String(r.collisions) },
  { id: "cwait", label: "Claim wait", cell: (r) => duration(r.claimWaitMs) },
  { id: "ywait", label: "Your wait", tip: "Time items sat at your gates", cell: (r) => duration(r.youWaitMs) },
  { id: "mu", label: "Median cost", tip: "Per finished item", cell: (r) => (r.items > 0 ? usd(r.medianUsd) : "–") },
  { id: "mw", label: "Median time", tip: "Per finished item", cell: (r) => (r.items > 0 ? duration(r.medianWallMs) : "–") },
];

export function LedgerTable({ rows, totals, groupLabel }: { rows: readonly FoundryLedgerRow[]; totals: FoundryLedgerRow; groupLabel: string }) {
  return (
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Ledger table">
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col" className={styles.stickyCol}>
              {groupLabel}
            </th>
            {LEDGER_COLUMNS.map((c) => (
              <th key={c.id} scope="col" title={c.tip}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className={styles.stickyCol} title={r.label}>
                {r.label || r.key}
              </th>
              {LEDGER_COLUMNS.map((c) => (
                <td key={c.id}>{c.cell(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={styles.stickyCol}>
              Total
            </th>
            {LEDGER_COLUMNS.map((c) => (
              <td key={c.id}>{c.cell(totals)}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
