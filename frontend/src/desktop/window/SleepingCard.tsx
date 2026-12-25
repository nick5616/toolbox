/**
 * What an asleep window shows (Phase 28 §4.7): the app's icon and name, the
 * document it had open, the app's live jobs, and when it went to sleep. Any
 * click wakes it (the tool remounts and restores itself, as in a fresh pop-out).
 */
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { ToolGlyph } from "@/components";
import { isActive, useJobs, type JobView } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { sharedStoreFamily } from "@/state/windows";
import { appMeta } from "../apps";
import { useDesktop, useWindow } from "../store";
import type { WindowId } from "../types";
import styles from "./SleepingCard.module.css";

/** "Asleep since 14:02" */
export function asleepSince(at: number): string {
  if (!at) return "Asleep";
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `Asleep since ${hh}:${mm}`;
}

/** The app's live jobs (and its family's), oldest first. A stable list until one of them changes. */
export function useAppJobs(app: string): JobView[] {
  const ids = useMemo(() => sharedStoreFamily(app), [app]);
  const list = useJobs(useShallow((s) => Object.values(s.byId).filter((j) => ids.includes(j.moduleId) && isActive(j))));
  return useMemo(() => [...list].sort((a, b) => a.createdAt - b.createdAt), [list]);
}

export function SleepingCard({ id }: { id: WindowId }) {
  const w = useWindow(id);
  const byId = useModules((s) => s.byId);
  const jobs = useAppJobs(w?.app ?? id);
  if (!w) return null;
  const meta = appMeta(w.app, byId);
  return (
    <button type="button" className={styles.card} onClick={() => useDesktop.getState().wake(id)} data-sleeping-card aria-label={`${meta?.name ?? w.app} is asleep. Click to wake it.`}>
      <ToolGlyph id={w.app} icon={meta?.icon} size={72} className={styles.icon} />
      <span className={styles.name}>{meta?.name ?? w.app}</span>
      {w.doc ? <span className={styles.docName}>{w.doc.name}</span> : null}
      {jobs.length > 0 ? (
        <ul className={styles.jobs}>
          {jobs.slice(0, 3).map((j) => (
            <li key={j.id} className={styles.job}>
              <span className={styles.jobTitle}>{j.title || j.moduleId}</span>
              <span className={styles.jobBar} aria-hidden="true">
                <span className={styles.jobFill} style={{ width: j.progress >= 0 ? `${Math.round(j.progress * 100)}%` : "35%" }} data-indeterminate={j.progress < 0 || undefined} />
              </span>
            </li>
          ))}
          {jobs.length > 3 ? <li className={styles.more}>and {jobs.length - 3} more</li> : null}
        </ul>
      ) : null}
      <span className={styles.hint}>{asleepSince(w.asleepAt)} · Click to wake</span>
    </button>
  );
}
