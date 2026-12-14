/**
 * Needs you (Phase 28 §8.2): what waits for a person. Pipeline steps waiting
 * for you (grouped by pipeline), Foundry items to review, a Picks session you
 * left recently, and jobs that failed and you haven't looked at. Each row
 * opens the right window at the right place.
 */
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { Icon, IconButton } from "@/components";
import { JobStatus } from "@/lib/api";
import { useFoundryNeedsYou, FOUNDRY_MODULE_ID } from "@/foundry/shell";
import { formatRelativeTime } from "@/lib/format";
import { useModules } from "@/state/modules";
import { useJobs } from "@/state/jobs";
import { useNeedsYou, usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { isApp } from "../apps";
import { usePlacesProjects } from "./usePlaces";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

const PICKS_ID = "picks";
/** A Picks session counts as "mid-round" for this long after you last touched it. */
export const PICKS_RECENT_MS = 3 * 24 * 3600_000;
const FAILED_SHOWN = 3;

interface NeedRowProps {
  icon: string;
  title: string;
  meta: string;
  tone?: "danger";
  onOpen: () => void;
  onDismiss?: () => void;
  tip?: string;
}

function NeedRow({ icon, title, meta, tone, onOpen, onDismiss, tip }: NeedRowProps) {
  return (
    <div className={styles.row}>
      <button type="button" className={styles.main} data-tip={tip} onClick={onOpen}>
        <Icon name={icon} size={16} className={styles.rowIcon} />
        <span className={styles.text}>
          <span className={styles.name}>{title}</span>
          <span className={tone === "danger" ? `${styles.meta} ${styles.danger}` : styles.meta}>{meta}</span>
        </span>
      </button>
      {onDismiss ? (
        <span className={styles.rowActions}>
          <IconButton size="sm" icon="x" label={`Dismiss ${title}`} data-tip="Mark as seen" onClick={onDismiss} />
        </span>
      ) : null}
    </div>
  );
}

function useFailedIds(): string[] {
  const seen = useUI((s) => s.seenFailed);
  return useJobs(
    useShallow((s) =>
      Object.values(s.byId)
        .filter((j) => !j.quiet && j.status === JobStatus.JobFailed && !seen.includes(j.id))
        .sort((a, b) => (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt))
        .slice(0, FAILED_SHOWN)
        .map((j) => j.id),
    ),
  );
}

function FailedRow({ id }: { id: string }) {
  const job = useJobs((s) => s.byId[id]);
  const mod = useModules((s) => s.byId[job?.moduleId ?? ""]);
  if (!job) return null;
  return (
    <NeedRow
      icon="triangle-alert"
      title={job.title || mod?.name || job.moduleId}
      meta={job.error || "Failed"}
      tone="danger"
      tip={isApp(job.moduleId) ? `Open ${mod?.name ?? job.moduleId}` : undefined}
      onOpen={() => {
        useUI.getState().markFailedSeen([id]);
        if (isApp(job.moduleId)) useUI.getState().navigate(job.moduleId);
      }}
      onDismiss={() => useUI.getState().markFailedSeen([id])}
    />
  );
}

export function NeedsWidget() {
  const waiting = useNeedsYou();
  const foundry = useFoundryNeedsYou();
  const projects = usePlacesProjects();
  const failed = useFailedIds();
  const foundryIcon = useModules((s) => s.byId[FOUNDRY_MODULE_ID]?.icon);
  const pipelineNames = usePipelines((s) => s.entries);

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; count: number }>();
    for (const w of waiting) {
      const g = m.get(w.run.pipelineId) ?? { name: w.run.name || pipelineNames.find((e) => e.pipeline.id === w.run.pipelineId)?.pipeline.name || "Pipeline", count: 0 };
      g.count++;
      m.set(w.run.pipelineId, g);
    }
    return [...m.entries()];
  }, [waiting, pipelineNames]);

  const picks = useMemo(() => {
    const now = Date.now();
    return projects.filter((p) => p.moduleId === PICKS_ID && p.updatedAt > 0 && now - p.updatedAt < PICKS_RECENT_MS).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 2);
  }, [projects]);

  const count = waiting.length + foundry + picks.length + failed.length;
  return (
    <WidgetFrame id="needs" empty={count === 0} count={count}>
      {groups.map(([pipelineId, g]) => (
        <NeedRow
          key={pipelineId}
          icon="workflow"
          title={g.name}
          meta={g.count === 1 ? "1 step waiting for you" : `${g.count} steps waiting for you`}
          tip="Open Pipelines → Needs you"
          onOpen={() => {
            usePipelines.getState().setTab("needs");
            useUI.getState().navigate("pipelines");
          }}
        />
      ))}
      {foundry > 0 ? (
        <NeedRow
          icon={foundryIcon || "box"}
          title="Foundry"
          meta={foundry === 1 ? "1 item waiting for you" : `${foundry} items waiting for you`}
          tip="Open Foundry"
          onOpen={() => useUI.getState().navigate(FOUNDRY_MODULE_ID)}
        />
      ) : null}
      {picks.map((p) => (
        <NeedRow
          key={p.id}
          icon="images"
          title={p.name}
          meta={`Picks · ${formatRelativeTime(p.updatedAt)} · keep going`}
          tip="Open this Picks session"
          onOpen={() => useUI.getState().handOff({ moduleId: p.moduleId, inputs: [], project: { id: p.id } })}
        />
      ))}
      {failed.map((id) => (
        <FailedRow key={id} id={id} />
      ))}
    </WidgetFrame>
  );
}
