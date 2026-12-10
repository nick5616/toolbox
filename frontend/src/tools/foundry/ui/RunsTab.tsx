/** The Runs tab (SPEC §8.2): every run of the item, with time, tokens, cache share and cost. Frozen props. */
import { modeLabel } from "@/foundry/selectors";
import { useEffect, useMemo, useState } from "react";
import { IconButton } from "@/components";
import type { FoundryItem, FoundryRunRecord } from "@/lib/api";
import { cacheShare, percent, runKindLabel, runStatusLabel, runStatusTone, runWallMs, sortRuns } from "@/foundry/term/runs";
import { useRunSelection } from "@/foundry/term/selection";
import { useFoundry } from "@/foundry/state";
import { Chip, Empty, duration, tokens, usd } from "./kit";
import { useItemRuns } from "./useItemRuns";
import styles from "./Runs.module.css";

function started(ms: number): string {
  return ms > 0 ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
}

function costTitle(c: FoundryRunRecord["cost"]): string {
  return `Plan ${usd(c.planUsd)} (notional, covered by your plan) · API ${usd(c.apiUsd)}`;
}

/** The problem or error text of a run ("" when it went fine). */
export function runProblem(r: FoundryRunRecord): string {
  if (r.problem?.message) return r.problem.hint ? `${r.problem.message} ${r.problem.hint}` : r.problem.message;
  return r.error;
}

export function RunsTab({ item }: { item: FoundryItem }) {
  const { runs, loaded, error } = useItemRuns(item.id);
  const select = useRunSelection((s) => s.select);
  const setTab = useFoundry((s) => s.setTab);
  const sorted = useMemo(() => sortRuns(runs), [runs]);
  const anyRunning = sorted.some((r) => r.status === "running");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(t);
  }, [anyRunning]);

  const open = (r: FoundryRunRecord, view?: "live" | "transcript") => {
    select(item.id, r.id, view);
    setTab("terminal");
  };

  if (error) return <Empty title="Couldn't read the runs">{error}</Empty>;
  if (!loaded) return <Empty title="Loading runs…" />;
  if (sorted.length === 0) return <Empty title="No runs yet" />;

  const c = item.cost;
  return (
    <div className={styles.tab}>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Status</th>
              <th scope="col">Model</th>
              <th scope="col">Effort</th>
              <th scope="col">Mode</th>
              <th scope="col">Billing</th>
              <th scope="col">Started</th>
              <th scope="col" className={styles.num}>
                Time
              </th>
              <th scope="col" className={styles.num}>
                In
              </th>
              <th scope="col" className={styles.num}>
                Out
              </th>
              <th scope="col" className={styles.num} title="Share of input tokens read from the prompt cache">
                Cache
              </th>
              <th scope="col" className={styles.num}>
                Cost
              </th>
              <th scope="col" className={styles.num}>
                Turns
              </th>
              <th scope="col">Result</th>
              <th scope="col">
                <span className={styles.sr}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const problem = runProblem(r);
              return (
                <tr key={r.id} className={styles.row} data-status={r.status} onClick={() => open(r)}>
                  <th scope="row">
                    <button type="button" className={styles.open} onClick={(e) => { e.stopPropagation(); open(r); }} title="Show this run's terminal">
                      {runKindLabel(r.kind)}
                    </button>
                  </th>
                  <td>
                    <Chip tone={runStatusTone(r.status)}>{runStatusLabel(r.status)}</Chip>
                  </td>
                  <td className={styles.mono}>{r.model || "—"}</td>
                  <td>{r.effort || "—"}</td>
                  <td>{r.mode ? modeLabel(r.mode) : "—"}</td>
                  <td>{r.billing ? <Chip tone={r.billing === "api" ? "sunstone" : "pearl"}>{r.billing}</Chip> : "—"}</td>
                  <td>{started(r.startedAt)}</td>
                  <td className={styles.num}>{duration(runWallMs(r, now))}</td>
                  <td className={styles.num}>{tokens(r.cost.inTokens)}</td>
                  <td className={styles.num}>{tokens(r.cost.outTokens)}</td>
                  <td className={styles.num}>{r.billing ? percent(cacheShare(r.cost)) : "—"}</td>
                  <td className={styles.num} title={costTitle(r.cost)}>
                    {r.billing ? usd(r.cost.usd) : "—"}
                  </td>
                  <td className={styles.num}>{r.turns || "—"}</td>
                  <td className={styles.result} title={problem}>
                    {problem ? <span className={styles.problem}>{problem}</span> : r.activity || ""}
                  </td>
                  <td>
                    <IconButton
                      size="sm"
                      icon="scroll-text"
                      label="Open transcript"
                      onClick={(e) => {
                        e.stopPropagation();
                        open(r, "transcript");
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={7}>
                Total · {sorted.length} {sorted.length === 1 ? "run" : "runs"}
              </th>
              <td className={styles.num}>{duration(c.wallMs)}</td>
              <td className={styles.num}>{tokens(c.inTokens)}</td>
              <td className={styles.num}>{tokens(c.outTokens)}</td>
              <td className={styles.num}>{percent(cacheShare(c))}</td>
              <td className={styles.num} title={costTitle(c)}>
                {usd(c.usd)}
              </td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
