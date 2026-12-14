import { useMemo, useState } from "react";
import { Button, EmptyState, Icon, SegmentedControl, Spinner, TextField } from "@/components";
import { LIGHT } from "@/forge/light";
import { WorkbenchStatus, type WorkbenchCard } from "@/lib/api";
import { useLazyThumb } from "@/lib/thumbs";
import { formatDuration, sinceText, sortCards, statusLabel } from "./logic";
import { Sparkline } from "./Sparkline";
import styles from "./Workbench.module.css";

type Filter = "all" | WorkbenchStatus;

const FILTERS = [
  { value: "all", label: "All", tip: "Every project" },
  { value: WorkbenchStatus.StatusActive, label: "Active", tip: "Projects you're working on" },
  { value: WorkbenchStatus.StatusIdea, label: "Ideas", tip: "Projects you haven't started" },
  { value: WorkbenchStatus.StatusPaused, label: "Paused", tip: "Projects on hold" },
  { value: WorkbenchStatus.StatusDone, label: "Done", tip: "Finished projects" },
] as const;

function CardCover({ path }: { path: string }) {
  const [ref, src] = useLazyThumb<HTMLDivElement>(path, 480);
  if (!path) return null;
  return <div ref={ref} className={styles.cardCover} style={src ? { backgroundImage: `url("${src}")` } : undefined} />;
}

export function ProjectCard({ card, now, onOpen }: { card: WorkbenchCard; now: number; onOpen: (id: string) => void }) {
  const spark = card.spark ?? [];
  return (
    <button
      type="button"
      className={styles.card}
      data-status={card.status}
      data-stalled={card.stalled ? "true" : "false"}
      data-testid="project-card"
      onClick={() => onOpen(card.id)}
      data-tip={card.stalled ? "No log entry for two weeks" : undefined}
    >
      {card.running && <span className={`${styles.runTrack} ${LIGHT.run}`} aria-hidden="true" />}
      <CardCover path={card.cover} />
      <span className={styles.cardTitle}>
        <span>{card.name}</span>
        <span className={styles.lamp} data-status={card.status}>
          {statusLabel(card.status)}
        </span>
      </span>
      <span className={styles.cardGoal}>{card.goal || "No goal yet"}</span>
      {card.nextAction && <span className={styles.cardNext}>{card.nextAction}</span>}
      <span className={styles.cardFoot}>
        <span>{card.openActions} to do</span>
        <span>{formatDuration(card.totalMs)}</span>
        <span className={styles.grow}>{card.lastLogAt ? `Logged ${sinceText(card.lastLogAt, now)}` : "Not logged yet"}</span>
        {spark.length > 1 && <Sparkline values={spark} width={64} height={20} label="First number over time" />}
      </span>
    </button>
  );
}

export interface WallProps {
  cards: WorkbenchCard[];
  loading: boolean;
  onOpen: (id: string) => void;
  onCreate: (name: string, goal: string) => Promise<void>;
  /** Files waiting to be added to the project the user picks. */
  pending: string[];
  onCancelPending: () => void;
}

/** All projects as lit cards. */
export function Wall({ cards, loading, onOpen, onCreate, pending, onCancelPending }: WallProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const shown = useMemo(() => sortCards(cards.filter((c) => filter === "all" || c.status === filter)), [cards, filter]);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onCreate(name, goal);
      setName("");
      setGoal("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.scroll}>
      {pending.length > 0 && (
        <div className={styles.focusBox} role="status" style={{ marginBottom: "var(--space-3)" }}>
          <Icon name="folder-open" size={14} />
          <span className={styles.grow}>
            Choose a project to add {pending.length} {pending.length === 1 ? "file" : "files"} to.
          </span>
          <Button size="sm" variant="ghost" onClick={onCancelPending}>
            Cancel
          </Button>
        </div>
      )}
      <form
        className={styles.newRow}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <TextField aria-label="Project name" placeholder="New project: Synth build, Short film…" value={name} onChange={(e) => setName(e.target.value)} />
        <TextField aria-label="Goal" placeholder="Goal (optional)" value={goal} onChange={(e) => setGoal(e.target.value)} />
        <Button type="submit" variant="primary" icon="plus" loading={busy} disabled={!name.trim()}>
          Start project
        </Button>
      </form>
      {cards.length > 0 && (
        <div className={styles.bar} style={{ marginBottom: "var(--space-3)" }}>
          <SegmentedControl aria-label="Show" size="sm" value={filter} onChange={setFilter} options={FILTERS} />
        </div>
      )}
      {loading ? (
        <Spinner label="Loading projects" />
      ) : cards.length === 0 ? (
        <EmptyState
          icon="hammer"
          title="Nothing on the bench yet"
          body="A project keeps its next actions, build log, files, time and progress photos together. The log is a plain note in your Library."
        />
      ) : shown.length === 0 ? (
        <p className={styles.hint}>No projects here.</p>
      ) : (
        <div className={styles.grid}>
          {shown.map((c) => (
            <ProjectCard key={c.id} card={c} now={now} onOpen={onOpen} />
          ))}
        </div>
      )}
    </div>
  );
}
