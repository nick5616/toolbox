/**
 * The taskbar's status area (Phase 28 §6.3). Each item shows only when it has
 * something to say, except Jobs: Focus, receiving files, clipboard recording,
 * Jobs (count and ring, opens Activity), Today (only when the widget column
 * isn't visible), the workspace chip, and the show-desktop sliver.
 */
import { useEffect, useRef } from "react";
import { Icon, cx } from "@/components";
import { hasPaths } from "@/lib/fileDrag";
import { useLanShare } from "@/state/lanshare";
import { useUI } from "@/state/ui";
import { useWorkspace, isPersonal } from "@/state/workspace";
import { useDesktop as useShellState } from "@/state/desktop";
import { useTrayStats } from "@/shell/JobTray";
import { FocusPill } from "@/shell/FocusPill";
import { WorkspaceChip } from "@/shell/WorkspaceChip";
import { useDesktop } from "../store";
import { WidgetStack } from "../widgets/Today";
import { Flyout } from "./Flyout";
import { useToday } from "./flyouts";
import { useRoving } from "./roving";
import { needsTodayFlyout } from "./model";
import { Volume } from "./Volume";
import styles from "./Taskbar.module.css";

/** Hovering the sliver this long while dragging files shows the desktop (§6.3). */
export const SLIVER_HOVER_MS = 600;
const RING_R = 9;
const RING_C = 2 * Math.PI * RING_R;

function openApp(app: string): void {
  useUI.getState().navigate(app);
}

function Receiving() {
  const on = useLanShare((s) => s.state.listening);
  const roving = useRoving("status:receiving");
  if (!on) return null;
  return (
    <button type="button" className={cx(styles.status, styles.receivingPulse)} data-testid="receiving-status" aria-label="Receiving files from other devices. Open Local File Transfer" data-tip="Receiving files from other devices. Open Local File Transfer" onClick={() => openApp("lan-share")} {...roving}>
      <Icon name="arrow-down-to-line" size={16} />
    </button>
  );
}

function ClipboardDot() {
  const recording = useShellState((s) => s.clipboard.recording && !s.clipboard.paused);
  const roving = useRoving("status:clipboard");
  if (!recording) return null;
  return (
    <button type="button" className={styles.status} data-testid="clipboard-status" aria-label="Clipboard history is recording. Open Clipboard" data-tip="Clipboard history is recording. Open Clipboard" onClick={() => openApp("clipboard")} {...roving}>
      <Icon name="clipboard" size={16} />
      <span className={styles.recordDot} aria-hidden="true" />
    </button>
  );
}

function Jobs() {
  const stats = useTrayStats();
  const open = useUI((s) => s.trayOpen);
  const roving = useRoving("status:jobs");
  const busy = stats.foreground > 0;
  const { value } = stats.aggregate;
  const label = busy ? `Activity: ${stats.summary}` : "Activity";
  return (
    <button
      type="button"
      className={cx(styles.status, styles.jobs, open && styles.pressed)}
      aria-label={label}
      aria-expanded={open}
      aria-haspopup="dialog"
      data-flyout-trigger
      data-testid="jobs-status"
      data-tip={stats.summary}
      data-tip-kbd="Mod+J"
      onClick={() => useUI.getState().setTrayOpen(!open)}
      {...roving}
    >
      <svg className={cx(styles.ring, busy && value < 0 && styles.ringSpin)} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle className={styles.ringTrack} cx="12" cy="12" r={RING_R} />
        {busy && <circle className={styles.ringValue} cx="12" cy="12" r={RING_R} strokeDasharray={RING_C} strokeDashoffset={RING_C * (1 - (value < 0 ? 0.3 : Math.min(1, value)))} transform="rotate(-90 12 12)" />}
      </svg>
      {busy && (
        <span className={styles.count} data-testid="jobs-count">
          {stats.foreground}
        </span>
      )}
      {stats.newFailures > 0 && <span className={styles.failedDot} data-testid="jobs-failed" data-tip={`${stats.newFailures} new ${stats.newFailures === 1 ? "failure" : "failures"}`} />}
    </button>
  );
}

function Today() {
  const open = useToday((s) => s.open);
  const roving = useRoving("status:today");
  return (
    <>
      <button
        type="button"
        className={cx(styles.status, open && styles.pressed)}
        aria-label="Today"
        aria-expanded={open}
        aria-haspopup="dialog"
        data-flyout-trigger
        data-tip="Today: jobs, things waiting for you, latest results"
        onClick={() => {
          useToday.getState().set(!open);
          if (!open) useUI.getState().setTrayOpen(false);
        }}
        {...roving}
      >
        <Icon name="calendar-days" size={16} />
      </button>
      {open && (
        <Flyout label="Today" width={360} testId="today" onClose={() => useToday.getState().set(false)}>
          <div className={styles.todayBody}>
            <WidgetStack compact />
          </div>
        </Flyout>
      )}
    </>
  );
}

function ShowDesktop() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={styles.sliver}
      aria-label="Home"
      data-tip="Home: every app"
      data-tip-kbd="Mod+Backslash"
      data-testid="show-desktop"
      onClick={() => useDesktop.getState().showDesktop()}
      onDragEnter={(e) => {
        if (!hasPaths(e) && !e.dataTransfer?.types.includes("Files")) return;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          if (!useDesktop.getState().showingDesktop) useDesktop.getState().showDesktop();
        }, SLIVER_HOVER_MS);
      }}
      onDragLeave={() => clearTimeout(timer.current)}
      onDrop={() => clearTimeout(timer.current)}
    />
  );
}

export function StatusArea() {
  const current = useWorkspace((s) => s.current);
  const areaW = useDesktop((s) => s.area.w);
  const focusedMode = useDesktop((s) => (s.focused ? (s.windows[s.focused]?.mode ?? null) : null));
  const todayNeeded = needsTodayFlyout(areaW, focusedMode);
  const todayOpen = useToday((s) => s.open);
  const trayOpen = useUI((s) => s.trayOpen);
  // The widget column came back (or Activity opened): the flyout has nothing to add.
  useEffect(() => {
    if (todayOpen && (!todayNeeded || trayOpen)) useToday.getState().set(false);
  }, [todayOpen, todayNeeded, trayOpen]);
  const showWorkspace = useWorkspace((s) => !!s.current && !isPersonal(s.current));
  return (
    <div className={styles.statusArea} data-testid="status-area">
      <FocusPill />
      <Receiving />
      <ClipboardDot />
      <Jobs />
      <Volume />
      {todayNeeded && <Today />}
      {current && showWorkspace && <WorkspaceChip collapsed={false} inline placement="above" />}
      <ShowDesktop />
    </div>
  );
}
