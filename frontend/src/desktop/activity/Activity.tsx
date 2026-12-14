/**
 * Activity (Phase 28 §9, Mod+J): the job tray as a flyout from the taskbar's
 * Jobs item, with this session's Notifications above the jobs.
 */
import { useUI } from "@/state/ui";
import { JobListPanel, useMarkFailedSeen, useTrayStats } from "@/shell/JobTray";
import { Flyout } from "../taskbar/Flyout";
import { Notifications } from "./Notifications";
import styles from "./Activity.module.css";

function ActivityPanel({ onClose }: { onClose: () => void }) {
  const stats = useTrayStats();
  useMarkFailedSeen(true, stats.failedIds);
  return (
    <Flyout label="Activity" onClose={onClose} width={440} testId="activity">
      <Notifications />
      <div className={styles.jobs}>
        <JobListPanel stats={stats} onClose={onClose} />
      </div>
    </Flyout>
  );
}

/** Open while `useUI.trayOpen` (Mod+J, the Jobs item, "Show" on a failure toast). */
export function Activity() {
  const open = useUI((s) => s.trayOpen);
  const setOpen = useUI((s) => s.setTrayOpen);
  return open ? <ActivityPanel onClose={() => setOpen(false)} /> : null;
}
