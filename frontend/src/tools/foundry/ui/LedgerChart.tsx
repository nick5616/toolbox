import { useId, useState } from "react";
import { usd } from "./kit";
import type { WeekPoint } from "./ledgerLogic";
import styles from "./ledger.module.css";

const W = 600;
const H = 170;
const PAD = { l: 44, r: 8, t: 14, b: 26 };

/** A rounded-up top for the axis: 1, 2 or 5 times a power of ten. */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/**
 * Cost per feature, per week: bars drawn by our code from tokens only. Every
 * bar carries its value as text, the whole chart has a text summary, and the
 * numbers are available as a table.
 */
export function LedgerChart({ points }: { points: readonly WeekPoint[] }) {
  const [table, setTable] = useState(false);
  const titleId = useId();
  const values = points.map((p) => p.perFeature ?? 0);
  const top = niceMax(Math.max(0, ...values));
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.min(28, slot * 0.6);
  const y = (v: number) => PAD.t + innerH - (v / top) * innerH;
  const withData = points.filter((p) => p.perFeature !== null);
  const summary =
    withData.length === 0
      ? "No features were finished in the last 12 weeks."
      : `Cost per finished feature by week, last ${points.length} weeks. ` +
        withData.map((p) => `Week of ${p.label}: ${usd(p.perFeature ?? 0)} for ${p.items} feature${p.items === 1 ? "" : "s"}`).join("; ") +
        ".";
  const ticks = [0, top / 2, top];
  return (
    <figure className={styles.chart}>
      <figcaption id={titleId} className={styles.chartTitle}>
        Cost per feature, by week
        <button type="button" className={styles.linkBtn} aria-pressed={table} onClick={() => setTable((t) => !t)}>
          {table ? "Show chart" : "Show as table"}
        </button>
      </figcaption>
      {table ? (
        <table className={styles.miniTable}>
          <caption className={styles.srOnly}>Cost per feature by week</caption>
          <thead>
            <tr>
              <th scope="col">Week of</th>
              <th scope="col">Features done</th>
              <th scope="col">Spend</th>
              <th scope="col">Per feature</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.start}>
                <th scope="row">{p.label}</th>
                <td>{p.items}</td>
                <td>{usd(p.usd)}</td>
                <td>{p.perFeature === null ? "–" : usd(p.perFeature)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img" aria-labelledby={titleId} aria-describedby={`${titleId}-d`}>
          <desc id={`${titleId}-d`}>{summary}</desc>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className={styles.grid} />
              <text x={PAD.l - 6} y={y(t) + 3} textAnchor="end" className={styles.axis}>
                {usd(t)}
              </text>
            </g>
          ))}
          {points.map((p, i) => {
            const cx = PAD.l + slot * i + slot / 2;
            const v = p.perFeature;
            return (
              <g key={p.start}>
                {v !== null && (
                  <>
                    <rect x={cx - barW / 2} y={y(v)} width={barW} height={Math.max(1, PAD.t + innerH - y(v))} rx={2} className={styles.barFill} />
                    <text x={cx} y={y(v) - 4} textAnchor="middle" className={styles.barLabel}>
                      {usd(v)}
                    </text>
                  </>
                )}
                {(i % 2 === points.length % 2 || points.length <= 6) && (
                  <text x={cx} y={H - 8} textAnchor="middle" className={styles.axis}>
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {withData.length === 0 && !table && <p className={styles.chartEmpty}>Nothing finished yet: bars appear once features reach Done.</p>}
    </figure>
  );
}
