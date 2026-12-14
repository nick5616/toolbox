/**
 * A window's title bar (Phase 28 §5.1), one 36 px row that never wraps:
 *
 *   [app icon ▾] [Title — doc •] [ToolHeader slot ……] [composition chips] [⤢] [─] [□] [✕]
 *
 * Its empty space drags the window; controls never start a drag. The slot is
 * where `<ToolHeader>` portals to; the chips are `CompositionBar` in its
 * condensed icon form.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon, IconButton, cx } from "@/components";
import { formatCombo, isMac } from "@/lib/platform";
import { openLibrary } from "@/lib/openLibrary";
import { CompositionBar } from "@/shell/CompositionBar";
import { useModules } from "@/state/modules";
import { sharedStoreFamily } from "@/state/windows";
import { appMeta, isApp, LIBRARY_APP, SETTINGS_APP } from "../apps";
import { usePrefs } from "../prefs";
import { useDesktop, useWindow } from "../store";
import type { WindowId } from "../types";
import { AppMenu, type AppMenuItem } from "./AppMenu";
import { SnapLayoutsFlyout } from "./SnapFlyout";
import { LAYOUT_HOVER_MS, useSnapLayouts } from "./snapLayouts";
import type { Gestures } from "./useGestures";
import styles from "./TitleBar.module.css";

const isShellApp = (app: string) => app === LIBRARY_APP || app === SETTINGS_APP;

/** The first free desktop-shortcut cell (the grid is W3's; this fills column by column, eight rows each). */
export function nextShortcutCell(taken: { col: number; row: number }[], rows = 8): { col: number; row: number } {
  for (let col = 0; col < 64; col++) {
    for (let row = 0; row < rows; row++) {
      if (!taken.some((t) => t.col === col && t.row === row)) return { col, row };
    }
  }
  return { col: 0, row: 0 };
}

/** The app menu's items for a window (read when it opens, so they are never stale). */
export function buildAppMenu(id: WindowId): AppMenuItem[] {
  const d = useDesktop.getState();
  const w = d.windows[id];
  if (!w) return [];
  const byId = useModules.getState().byId;
  const prefs = usePrefs.getState();
  const items: AppMenuItem[] = [];

  const family = sharedStoreFamily(w.app).filter((m) => isApp(m, byId));
  if (family.length > 1) {
    for (const m of family) {
      items.push({ id: `app:${m}`, label: appMeta(m, byId)?.name ?? m, icon: appMeta(m, byId)?.icon, checked: m === w.app, onSelect: () => useDesktop.getState().setApp(id, m) });
    }
  }
  const pinned = prefs.pins.includes(w.app);
  items.push({
    id: "pin",
    label: pinned ? "Unpin from taskbar" : "Pin to taskbar",
    icon: pinned ? "pin-off" : "pin",
    separator: family.length > 1,
    onSelect: () => usePrefs.getState().togglePin(w.app),
  });
  const onDesktop = prefs.shortcuts.some((s) => s.kind === "tool" && s.id === w.app);
  items.push({
    id: "desktop",
    label: onDesktop ? "On the desktop" : "Add to desktop",
    icon: "monitor",
    disabled: onDesktop,
    onSelect: () => {
      const cur = usePrefs.getState().shortcuts;
      usePrefs.getState().setShortcuts([...cur, { kind: "tool", id: w.app, label: "", ...nextShortcutCell(cur) }]);
    },
  });
  if (!isShellApp(w.app)) items.push({ id: "library", label: "Show in Library", icon: "history", onSelect: () => openLibrary({ moduleId: w.app }) });
  items.push({ id: "popout", label: "Pop out into its own window", icon: "picture-in-picture-2", separator: true, disabled: isShellApp(w.app), onSelect: () => void useDesktop.getState().popOut(id) });
  items.push({
    id: "fullscreen",
    label: w.mode === "fullscreen" ? "Leave full screen" : "Full screen",
    icon: w.mode === "fullscreen" ? "minimize-2" : "maximize-2",
    hint: formatCombo("Mod+Shift+F"),
    onSelect: () => useDesktop.getState().toggleFullscreen(id),
  });
  const holds = Object.values(w.keepAwake);
  items.push(
    w.awake
      ? { id: "sleep", label: "Sleep", icon: "moon", disabled: holds.length > 0, tip: holds.length > 0 ? `Can't sleep: ${holds.join(", ")}` : "Free this window's memory; click it to wake", onSelect: () => void useDesktop.getState().sleep(id) }
      : { id: "wake", label: "Wake", icon: "play", onSelect: () => useDesktop.getState().wake(id) },
  );
  items.push({ id: "close", label: "Close", icon: "x", separator: true, hint: formatCombo("Mod+Shift+W"), onSelect: () => useDesktop.getState().requestClose(id) });
  return items;
}

export interface TitleBarProps {
  id: WindowId;
  titleId: string;
  setSlot: (el: HTMLElement | null) => void;
  gestures: Gestures;
  /** Leave room for the macOS traffic lights (a maximised window's bar takes the OS strip). */
  trafficLights: boolean;
  /** The tool's own header (in the slot) already names the document: don't repeat it (polish rule "never repeat a title"). */
  hideDoc?: boolean;
}

export function TitleBar({ id, titleId, setSlot, gestures, trafficLights, hideDoc = false }: TitleBarProps) {
  const w = useWindow(id);
  const byId = useModules((s) => s.byId);
  const [maxEl, setMaxEl] = useState<HTMLButtonElement | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setMaxRef = useCallback((el: HTMLButtonElement | null) => setMaxEl(el), []);

  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  if (!w) return null;
  const meta = appMeta(w.app, byId);
  const name = meta?.name ?? w.app;
  const maximized = w.mode === "maximized";
  const full = `${name}${w.doc ? ` — ${w.doc.name}` : ""}${w.doc?.dirty ? " (unsaved changes)" : ""}`;
  const poppable = !isShellApp(w.app);
  const desk = useDesktop.getState;

  const onMaxEnter = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => useSnapLayouts.getState().show(id), LAYOUT_HOVER_MS);
  };
  const onMaxLeave = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      if (!document.querySelector("[data-snap-layouts]:hover")) useSnapLayouts.getState().hide();
    }, 250);
  };

  const style: CSSProperties | undefined = trafficLights ? { paddingLeft: 78 } : undefined;

  return (
    <header
      className={cx(styles.titlebar, "forge-chrome", "forge-sheen", w.doc && !hideDoc && styles.hasDoc, isMac && maximized && styles.drag)}
      style={style}
      onPointerDown={gestures.onTitlePointerDown}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest("button, input, a, [data-no-drag]")) desk().toggleMaximize(id);
      }}
      data-titlebar
    >
      <AppMenu
        label={`${name} menu`}
        trigger={<Icon name={meta?.icon ?? "app-window"} size={16} className={styles.icon} />}
        items={() => buildAppMenu(id)}
        className={styles.noDrag}
      />
      <h2 id={titleId} className={styles.title} title={full}>
        <span className={styles.name}>{name}</span>
        {w.doc && !hideDoc ? (
          <span className={styles.doc}>
            <span className={styles.sep}> — </span>
            {w.doc.name}
          </span>
        ) : null}
        {w.doc?.dirty ? (
          <span className={styles.dirty} role="img" aria-label="unsaved changes">
            {" "}
            •
          </span>
        ) : null}
      </h2>
      <div ref={setSlot} className={cx(styles.slot, styles.noDrag)} data-testid="header-slot" />
      <div className={cx(styles.chips, styles.noDrag)}>
        <CompositionBar view={w.app} condensed iconOnly />
      </div>
      <div className={cx(styles.controls, styles.noDrag)}>
        {poppable ? <IconButton size="sm" icon="picture-in-picture-2" label="Pop out" data-tip="Open in its own window" onClick={() => void desk().popOut(id)} /> : null}
        <IconButton size="sm" icon="minus" label="Minimise" kbd="Mod+M" onClick={() => desk().minimize(id)} />
        <IconButton
          ref={setMaxRef}
          size="sm"
          icon={maximized ? "minimize-2" : "maximize-2"}
          label={maximized ? "Restore" : "Maximise"}
          kbd="Mod+Alt+ArrowUp"
          aria-haspopup="dialog"
          onClick={() => {
            useSnapLayouts.getState().hide();
            desk().toggleMaximize(id);
          }}
          onPointerEnter={onMaxEnter}
          onPointerLeave={onMaxLeave}
        />
        <IconButton size="sm" icon="x" label="Close" kbd="Mod+Shift+W" className={styles.close} onClick={() => desk().requestClose(id)} />
      </div>
      <SnapLayoutsFlyout id={id} anchor={maxEl} />
    </header>
  );
}
