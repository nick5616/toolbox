/**
 * Next up (Phase 28 §8.2): the next three scheduled pipeline fires, how many
 * watch folders are being watched, and the Focus session if one is on. It
 * follows the stores (`pipelines:changed`, `focus:changed`); the only clock is
 * a once-a-minute repaint while a Focus session shows its minutes left.
 */
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components";
import { focusDuration, focusMinutesLeft } from "@/shell/focusShell";
import { isActive as focusIsActive, useFocus } from "@/state/focus";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { FOCUS_MODULE_ID } from "@/state/focus";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

export const FIRES_SHOWN = 3;
const DAY = 86_400_000;

/** "7:00 AM", "Tomorrow 7:00 AM", "Tue 7:00 AM" (a week or more away adds the date). */
export function formatNext(ms: number, now: number = Date.now()): string {
  const time = new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const startOf = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((startOf(ms) - startOf(now)) / DAY);
  if (days <= 0) return time;
  if (days === 1) return `Tomorrow ${time}`;
  if (days < 7) return `${new Date(ms).toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

function useMinuteTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

function goPipelines(pipelineId?: string): void {
  const p = usePipelines.getState();
  if (pipelineId) p.selectPipeline(pipelineId);
  p.setTab("pipelines");
  useUI.getState().navigate("pipelines");
}

export function NextWidget() {
  const entries = usePipelines((s) => s.entries);
  const focus = useFocus((s) => s.state);
  const focusOn = focusIsActive(focus) && focus.session !== null;
  const now = useMinuteTick(focusOn);

  const fires = useMemo(
    () =>
      entries
        .filter((e) => e.schedule.active && e.schedule.next > 0)
        .sort((a, b) => a.schedule.next - b.schedule.next)
        .slice(0, FIRES_SHOWN),
    [entries],
  );
  const watching = useMemo(() => entries.filter((e) => e.watch.active), [entries]);
  const empty = fires.length === 0 && watching.length === 0 && !focusOn;

  return (
    <WidgetFrame id="next" empty={empty}>
      {focusOn && focus.session ? (
        <div className={styles.row}>
          <button type="button" className={styles.main} data-tip="Open Focus" onClick={() => useUI.getState().navigate(FOCUS_MODULE_ID)}>
            <Icon name="focus" size={16} className={styles.rowIcon} />
            <span className={styles.text}>
              <span className={styles.name}>Focus session</span>
              <span className={styles.meta}>{focusDuration(focusMinutesLeft(focus.session.endsAt, now))} left</span>
            </span>
          </button>
        </div>
      ) : null}
      {fires.map((e) => (
        <div key={e.pipeline.id} className={styles.row}>
          <button type="button" className={styles.main} data-tip="Open this pipeline" onClick={() => goPipelines(e.pipeline.id)}>
            <Icon name="calendar-clock" size={16} className={styles.rowIcon} />
            <span className={styles.text}>
              <span className={styles.name}>{e.pipeline.name}</span>
              <span className={styles.meta}>{formatNext(e.schedule.next, now)}</span>
            </span>
          </button>
        </div>
      ))}
      {watching.length > 0 ? (
        <div className={styles.row}>
          <button
            type="button"
            className={styles.main}
            data-tip={watching.map((e) => e.pipeline.name).join(", ")}
            onClick={() => goPipelines(watching.length === 1 ? watching[0]?.pipeline.id : undefined)}
          >
            <Icon name="folder-open" size={16} className={styles.rowIcon} />
            <span className={styles.text}>
              <span className={styles.name}>{watching.length === 1 ? "1 watch folder" : `${watching.length} watch folders`}</span>
              <span className={styles.meta}>{watching.length === 1 ? (watching[0]?.pipeline.name ?? "") : "Watching for new files"}</span>
            </span>
          </button>
        </div>
      ) : null}
    </WidgetFrame>
  );
}
