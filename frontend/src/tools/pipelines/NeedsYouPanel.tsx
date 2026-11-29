import { EmptyState } from "@/components";
import { useNeedsYou, type WaitingCell } from "@/state/pipelines";
import { NeedsYouCard } from "./NeedsYouCard";
import styles from "./NeedsYouPanel.module.css";

/** Waiting cells grouped by run, oldest run first (the order useNeedsYou gives). */
export function byRun(cells: readonly WaitingCell[]): { runId: string; name: string; cells: WaitingCell[] }[] {
  const groups = new Map<string, { runId: string; name: string; cells: WaitingCell[] }>();
  for (const w of cells) {
    const g = groups.get(w.run.id) ?? { runId: w.run.id, name: w.run.name, cells: [] };
    g.cells.push(w);
    groups.set(w.run.id, g);
  }
  return [...groups.values()];
}

/**
 * The "Needs you" tab: every pipeline step holding for a person, across all
 * runs, in one place. Checks, steps you do in their tool, tools waiting on you
 * (Picks) and steps that stopped on a problem they can't solve by themselves.
 */
export function NeedsYouPanel() {
  const waiting = useNeedsYou();
  if (waiting.length === 0) {
    return (
      <div className={styles.empty}>
        <EmptyState
          icon="hand"
          title="Nothing needs you"
          body="When a run needs a person (files to check, a step you do yourself, or a problem a tool can't solve on its own), it holds here until you decide."
        />
      </div>
    );
  }
  return (
    <div className={styles.root} data-testid="needs-you">
      {byRun(waiting).map((g) => (
        <section key={g.runId} className={styles.group} aria-label={g.name}>
          {g.cells.map((w) => (
            <NeedsYouCard key={`${w.item.index}:${w.step.id}`} w={w} showRun />
          ))}
        </section>
      ))}
    </div>
  );
}
