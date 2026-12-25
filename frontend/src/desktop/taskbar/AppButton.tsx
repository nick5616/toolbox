/**
 * One taskbar button (Phase 28 §6.1): the state underline, the jobs fill, the
 * badge and failure dot, the hover preview, the jump list, drag to reorder,
 * and the drag-over-to-bring-up / drop-to-hand-files behaviour.
 */
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Icon, cx, familyOf, paintOf, ToolGlyph } from "@/components";
import { hasPaths, hasTool, readTool, startToolDrag } from "@/lib/fileDrag";
import { preloadToolView } from "@/lib/toolActions";
import { focusWindow } from "@/lib/windows";
import { appMeta, isApp } from "../apps";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { activateItem } from "./actions";
import { useWindowJobs } from "./hooks";
import { JumpList } from "./JumpList";
import { buttonState, reorderPins, type TaskbarItem } from "./model";
import { PREVIEW_DELAY_MS, PreviewCard } from "./PreviewCard";
import { useRoving } from "./roving";
import styles from "./Taskbar.module.css";

/** Dragging a file over a button this long brings its window up (§6.1). */
export const DRAG_HOVER_MS = 600;

export interface AppButtonProps {
  item: TaskbarItem;
  /** 1-based position for the Mod+digit hint (> 9 shows none). */
  position: number;
  labels: boolean;
  /** Numeric badge: things waiting for you in this app. */
  badge: number;
  badgeTip?: string;
  /** A failed job of this app hasn't been seen. */
  failed: boolean;
  /** A Focus session is on (Focus's button). */
  focusing?: boolean;
  /** Receiving files is on (Local File Transfer's button). */
  receiving?: boolean;
}

const STATE_TEXT: Record<string, string> = { focused: "focused", running: "open", minimized: "open", asleep: "asleep", popped: "in its own window", idle: "" };

export const AppButton = memo(function AppButton({ item, position, labels, badge, badgeTip, failed, focusing, receiving }: AppButtonProps) {
  const meta = appMeta(item.app);
  const w = useDesktop((s) => s.windows[item.id]);
  const isFocused = useDesktop((s) => s.focused === item.id);
  const jobs = useWindowJobs(item.id);
  const roving = useRoving(`app:${item.id}`);
  const btn = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<DOMRect | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const state = buttonState(w, isFocused, !!item.popped);
  const name = meta?.name ?? item.app;

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(dragTimer.current);
    },
    [],
  );

  const showSoon = useCallback(() => {
    clearTimeout(timer.current);
    if (menu) return;
    timer.current = setTimeout(() => {
      const r = btn.current?.getBoundingClientRect();
      if (r) setPreview(r);
    }, PREVIEW_DELAY_MS);
  }, [menu]);
  const hideSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPreview(null), 160);
  }, []);
  const keepPreview = useCallback(() => clearTimeout(timer.current), []);

  const bringUp = () => {
    const d = useDesktop.getState();
    if (item.popped) void focusWindow(item.popped);
    else if (d.windows[item.id]) d.focus(item.id);
    else d.open(item.app);
  };
  const cancelDragTimer = () => {
    clearTimeout(dragTimer.current);
    dragTimer.current = undefined;
  };

  const label = [
    name,
    badge > 0 ? `${badge} waiting for you` : "",
    failed ? "a job failed" : "",
    jobs.active > 0 ? `${jobs.active} ${jobs.active === 1 ? "job" : "jobs"} running` : "",
    STATE_TEXT[state] ?? "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className={styles.slot} onPointerEnter={showSoon} onPointerLeave={hideSoon}>
      <button
        ref={btn}
        type="button"
        className={cx(styles.app, styles[state], labels && item.running && styles.labelled, jobs.fill < 0 && jobs.active > 0 && styles.indeterminate)}
        style={{ ...paintOf(familyOf(item.app)), ...(jobs.active > 0 && jobs.fill >= 0 ? ({ "--fill": `${Math.round(jobs.fill * 100)}%` } as React.CSSProperties) : null) }}
        data-taskbar-app={item.id}
        data-state={state}
        data-jobs={jobs.active > 0 ? jobs.active : undefined}
        id={`tool-drop:${item.app}`}
        data-file-drop-target
        aria-label={label}
        aria-current={isFocused && state === "focused" ? "true" : undefined}
        data-tip={item.running ? undefined : name}
        data-tip-kbd={position <= 9 ? `Mod+${position}` : undefined}
        draggable
        onDragStart={(e) => {
          setPreview(null);
          startToolDrag(e, item.app);
        }}
        onClick={() => {
          setPreview(null);
          activateItem(item);
        }}
        onAuxClick={(e) => {
          if (e.button === 1) activateItem(item);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setPreview(null);
          setMenu({ x: e.clientX, y: btn.current?.getBoundingClientRect().top ?? e.clientY });
        }}
        onPointerEnter={() => preloadToolView(item.app)}
        onDragEnter={(e) => {
          if (!hasPaths(e) && !e.dataTransfer?.types.includes("Files")) return;
          if (!dragTimer.current) dragTimer.current = setTimeout(bringUp, DRAG_HOVER_MS);
        }}
        onDragOver={(e) => {
          if (hasTool(e)) e.preventDefault();
        }}
        onDragLeave={cancelDragTimer}
        onDrop={(e) => {
          cancelDragTimer();
          // A tool dragged here (from Start or another button) is pinned before this one.
          if (!hasTool(e)) return;
          const app = readTool(e);
          if (!app || !isApp(app)) return;
          e.preventDefault();
          e.stopPropagation();
          const { pins, setPins } = usePrefs.getState();
          setPins(reorderPins(pins, app, item.pinned ? item.app : null));
        }}
        {...roving}
      >
        <ToolGlyph id={item.app} icon={meta?.icon} size={26} />
        {jobs.active > 0 && (
          <span
            className={cx(styles.runTrack, "forge-run")}
            style={jobs.fill >= 0 ? ({ width: `${Math.max(8, Math.round(jobs.fill * 100))}%` } as React.CSSProperties) : undefined}
            data-testid="run-light"
            aria-hidden="true"
          />
        )}
        {labels && item.running && <span className={styles.label}>{name}</span>}
        {badge > 0 && (
          <span className={cx(styles.badge, "forge-pulse")} data-testid={`badge-${item.id}`} data-tip={badgeTip ?? "Waiting for you"}>
            {badge > 99 ? "99+" : badge}
          </span>
        )}
        {failed && <span className={styles.failedDot} data-testid="failed-dot" data-tip="A job failed. Open the app to see it" />}
        {focusing && <span className={styles.liveDot} data-testid="focus-indicator" data-tip="A focus session is on" />}
        {receiving && <span className={cx(styles.liveDot, styles.receiving)} data-testid="receiving-indicator" data-tip="Receiving files from other devices" />}
        {item.popped && <Icon name="external-link" size={9} className={styles.poppedMark} />}
      </button>
      {preview && <PreviewCard item={item} rect={preview} onEnter={keepPreview} onLeave={hideSoon} />}
      {menu && <JumpList item={item} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );
});
