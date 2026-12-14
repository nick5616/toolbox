import { useState } from "react";
import { Button, EmptyState, IconButton, TextField } from "@/components";
import { WorkbenchService } from "@/lib/api";
import type { PanelProps } from "./ActionsPanel";
import type { Metric } from "./useProject";
import { formatNumber, metricStats, metricText, parseReading } from "./logic";
import { Sparkline } from "./Sparkline";
import styles from "./Workbench.module.css";

function MetricCard({ m, act }: { m: Metric; act: PanelProps["act"] }) {
  const [text, setText] = useState("");
  const stats = metricStats(m.points);
  const value = parseReading(text);
  const record = async () => {
    if (value === null) return;
    if (await act((id) => WorkbenchService.AddPoint(id, m.id, value, 0))) setText("");
  };
  return (
    <section className={styles.metric} aria-label={m.name} data-testid="metric">
      <div>
        <div className={styles.metricName}>
          <span>{m.name}</span>
          <span className={styles.delta}>
            {m.points.length} {m.points.length === 1 ? "reading" : "readings"}
            {stats.min !== null && stats.max !== null && m.points.length > 1 ? ` · ${formatNumber(stats.min)} to ${formatNumber(stats.max)}` : ""}
          </span>
        </div>
        <div className={styles.metricValue}>
          {stats.latest === null ? "–" : metricText(m, stats.latest)}
          {stats.change !== null && stats.change !== 0 && (
            <span className={styles.delta}>
              {" "}
              {stats.change > 0 ? "+" : "−"}
              {formatNumber(Math.abs(stats.change))}
            </span>
          )}
        </div>
      </div>
      <Sparkline values={m.points.map((p) => p.value)} width={150} height={40} label={`${m.name} over time`} />
      <div className={styles.metricFoot}>
        <TextField
          size="sm"
          mono
          aria-label={`New ${m.name} reading`}
          placeholder={m.unit ? `Now (${m.unit})` : "Now"}
          inputMode="decimal"
          value={text}
          invalid={text.trim() !== "" && value === null}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void record();
          }}
        />
        <Button size="sm" disabled={value === null} onClick={() => void record()}>
          Record
        </Button>
        <span className={styles.grow} />
        {m.points.length > 0 && (
          <IconButton
            size="sm"
            icon="rotate-ccw"
            label="Remove the last reading"
            onClick={() => void act((id) => WorkbenchService.RemovePoint(id, m.id, m.points[m.points.length - 1]!.at))}
          />
        )}
        <IconButton size="sm" icon="trash-2" label={`Stop tracking ${m.name}`} onClick={() => void act((id) => WorkbenchService.RemoveMetric(id, m.id))} />
      </div>
    </section>
  );
}

/** Numbers over time that you define, drawn as lit sparklines. */
export function NumbersPanel({ project, act }: PanelProps) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const add = async () => {
    if (!name.trim()) return;
    if (await act((id) => WorkbenchService.AddMetric(id, name, unit))) {
      setName("");
      setUnit("");
    }
  };
  const metrics = project.doc.metrics;
  return (
    <div className={styles.panel}>
      <form
        className={styles.addRow}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextField aria-label="Number to track" placeholder="Track a number: BPM reached, prints, words…" value={name} onChange={(e) => setName(e.target.value)} />
        <TextField aria-label="Unit" placeholder="Unit" wrapperClassName={styles.unitField} value={unit} onChange={(e) => setUnit(e.target.value)} style={{ width: 80 }} />
        <Button type="submit" variant="primary" icon="plus" disabled={!name.trim()}>
          Track
        </Button>
      </form>
      {metrics.length === 0 ? (
        <EmptyState icon="chart-column" title="No numbers yet" body="Pick something you can count, then add a reading whenever it changes." />
      ) : (
        metrics.map((m) => <MetricCard key={m.id} m={m} act={act} />)
      )}
    </div>
  );
}
