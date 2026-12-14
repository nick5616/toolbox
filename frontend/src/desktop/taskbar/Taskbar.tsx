/**
 * The taskbar (Phase 28 §6): Start, the pinned and running apps, the status
 * area and the show-desktop sliver. 44 px, never wraps: labels drop first, then
 * the extra buttons go into a ⋯ menu. Auto-hides per `desktop.taskbar.autoHide`.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon, cx } from "@/components";
import { useToastStore } from "@/components/toast";
import { hasTool, readTool } from "@/lib/fileDrag";
import { useElementSize } from "@/lib/useElementSize";
import { useFocus, FOCUS_MODULE_ID, isActive as focusIsActive } from "@/state/focus";
import { LAN_MODULE_ID, useLanShare } from "@/state/lanshare";
import { useUI } from "@/state/ui";
import { FOUNDRY_MODULE_ID } from "@/foundry/shell";
import { Activity } from "../activity/Activity";
import { appMeta, isApp } from "../apps";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { activateItem, useTaskbarItems } from "./actions";
import { AppButton } from "./AppButton";
import { useClearFailedOnFocus, useNeedsBadges, useUnseenFailed } from "./hooks";
import { useToday } from "./flyouts";
import { fitButtons, reorderPins, shouldAutoHide, type TaskbarItem } from "./model";
import { RovingProvider, rovingKeyDown, useRoving } from "./roving";
import { StatusArea } from "./StatusArea";
import styles from "./Taskbar.module.css";

/** The roving stop Start owns; F6 lands here. */
export const TASKBAR_ENTRY = "start";

/** Moves keyboard focus into the taskbar (F6). */
export function focusTaskbar(): void {
  document.querySelector<HTMLElement>('[data-region="taskbar"] [data-roving]')?.focus();
}

function StartButton() {
  const open = useUI((s) => s.paletteOpen);
  const roving = useRoving(TASKBAR_ENTRY);
  return (
    <button
      type="button"
      className={cx(styles.start, open && styles.pressed)}
      aria-label="Start"
      aria-expanded={open}
      aria-haspopup="dialog"
      data-start-trigger
      data-tip="Start: find a tool, action or file"
      data-tip-kbd="Mod+K"
      data-testid="start-button"
      onClick={() => useUI.getState().setPaletteOpen(!open)}
      {...roving}
    >
      <Icon name="layout-grid" size={20} />
    </button>
  );
}

function OverflowMenu({ items, onClose }: { items: TaskbarItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: Event) => {
      const t = e.target as Element | null;
      if (t && !ref.current?.contains(t) && !t.closest("[data-overflow-trigger]")) onClose();
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className={styles.overflowMenu}
      role="menu"
      aria-label="More apps"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const all = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
          const at = all.indexOf(document.activeElement as HTMLElement);
          all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
        }
      }}
    >
      {items.map((it) => {
        const meta = appMeta(it.app);
        return (
          <button
            key={it.id}
            type="button"
            role="menuitem"
            className={styles.overflowItem}
            data-overflow-app={it.id}
            onClick={() => {
              onClose();
              activateItem(it);
            }}
          >
            <Icon name={meta?.icon ?? "app-window"} size={16} />
            <span>{meta?.name ?? it.app}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The auto-hide rule (§6.4) and what reveals the bar again. */
function useAutoHide(): { hidden: boolean; handlers: React.HTMLAttributes<HTMLDivElement> } {
  const mode = usePrefs((s) => s.autoHide);
  const focusedMode = useDesktop((s) => (s.focused ? (s.windows[s.focused]?.mode ?? null) : null));
  const [innerH, setInnerH] = useState(() => (typeof window === "undefined" ? 1080 : window.innerHeight));
  useEffect(() => {
    const on = () => setInnerH(window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const paletteOpen = useUI((s) => s.paletteOpen);
  const trayOpen = useUI((s) => s.trayOpen);
  const todayOpen = useToday((s) => s.open);
  const clickToast = useToastStore((s) => s.toasts.some((t) => !t.leaving && (t.action || t.secondaryAction)));
  const [hover, setHover] = useState(false);
  const [within, setWithin] = useState(false);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(leave.current), []);

  const want = shouldAutoHide(mode, focusedMode, innerH);
  const revealed = hover || within || paletteOpen || trayOpen || todayOpen || clickToast;
  const reveal = () => {
    clearTimeout(leave.current);
    setHover(true);
  };
  return {
    hidden: want && !revealed,
    handlers: {
      onPointerEnter: reveal,
      onDragEnter: reveal,
      onPointerLeave: () => {
        clearTimeout(leave.current);
        leave.current = setTimeout(() => setHover(false), 300);
      },
      onFocusCapture: () => setWithin(true),
      onBlurCapture: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setWithin(false);
      },
    },
  };
}

export function Taskbar() {
  const items = useTaskbarItems();
  const reduce = usePrefs((s) => s.reduceMotion);
  const focused = useDesktop((s) => s.focused);
  const badges = useNeedsBadges();
  const failed = useUnseenFailed();
  useClearFailedOnFocus(focused, failed);
  const focusOn = useFocus((s) => focusIsActive(s.state));
  const lanListening = useLanShare((s) => s.state.listening);
  const [appsEl, setAppsEl] = useState<HTMLElement | null>(null);
  const { width } = useElementSize(appsEl);
  const fit = useMemo(() => fitButtons(items, width, focused), [items, width, focused]);
  const [more, setMore] = useState(false);
  const { hidden, handlers } = useAutoHide();

  // Keep toasts above the bar (a hidden bar leaves only its edge).
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--toaster-bottom", hidden ? "18px" : "calc(var(--taskbar-h) + 16px)");
  }, [hidden]);

  const badgeTip = (it: TaskbarItem) =>
    it.app === FOUNDRY_MODULE_ID ? "Foundry items waiting for you: a spec to review, a check, a deploy, or something stuck" : "Pipeline steps waiting for you to do something";

  return (
    <RovingProvider initial={TASKBAR_ENTRY}>
      <div className={cx(styles.root, hidden && styles.hidden)} data-region="taskbar" data-hidden={hidden ? "true" : undefined} data-reduce-motion={reduce ? "true" : undefined} {...handlers}>
        <div className={styles.edge} aria-hidden="true" />
        <div className={cx(styles.bar, "forge-chrome", "forge-sheen")} role="toolbar" aria-label="Taskbar" aria-orientation="horizontal" onKeyDown={rovingKeyDown}>
          <StartButton />
          <div
            ref={setAppsEl}
            className={styles.apps}
            onDragOver={(e) => hasTool(e) && e.preventDefault()}
            onDrop={(e) => {
              if (!hasTool(e)) return;
              const app = readTool(e);
              if (!app || !isApp(app)) return;
              e.preventDefault();
              const { pins, setPins } = usePrefs.getState();
              setPins(reorderPins(pins, app, null));
            }}
          >
            {fit.visible.map((it) => (
              <AppButton
                key={it.id}
                item={it}
                position={items.indexOf(it) + 1}
                labels={fit.labels}
                badge={badges[it.id] ?? 0}
                badgeTip={badgeTip(it)}
                failed={(failed[it.id]?.length ?? 0) > 0}
                focusing={it.id === FOCUS_MODULE_ID && focusOn}
                receiving={it.id === LAN_MODULE_ID && lanListening}
              />
            ))}
            {fit.overflow.length > 0 && (
              <div className={styles.slot}>
                <OverflowButton count={fit.overflow.length} open={more} onToggle={() => setMore(!more)} />
                {more && <OverflowMenu items={fit.overflow} onClose={() => setMore(false)} />}
              </div>
            )}
          </div>
          <StatusArea />
        </div>
      </div>
      <Activity />
    </RovingProvider>
  );
}

function OverflowButton({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const roving = useRoving("overflow");
  return (
    <button type="button" className={cx(styles.app, styles.more, open && styles.pressed)} aria-label={`${count} more ${count === 1 ? "app" : "apps"}`} aria-haspopup="menu" aria-expanded={open} data-overflow-trigger data-tip="More apps" onClick={onToggle} {...roving}>
      <Icon name="ellipsis" size={18} />
    </button>
  );
}
