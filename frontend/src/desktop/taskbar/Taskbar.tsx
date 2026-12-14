/**
 * The taskbar (Phase 28 §6). W0 stub: Start (opens the palette), one button
 * per open window with the §6.1 click semantics, and the jobs toggle. W2
 * replaces it (pins, progress, badges, previews, jump lists, status area).
 */
import { Icon, IconButton, cx } from "@/components";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import { appMeta } from "../apps";
import { useDesktop, useOrder } from "../store";
import type { WindowId } from "../types";
import styles from "./Taskbar.module.css";

function WindowButton({ id }: { id: WindowId }) {
  const w = useDesktop((s) => s.windows[id]);
  const focused = useDesktop((s) => s.focused === id);
  const byId = useModules((s) => s.byId);
  if (!w) return null;
  const meta = appMeta(w.app, byId);
  const click = () => {
    const d = useDesktop.getState();
    if (focused && !w.minimized) d.minimize(id);
    else d.focus(id);
  };
  return (
    <button type="button" className={cx(styles.app, focused && !w.minimized && styles.focused)} data-taskbar-app={id} onClick={click} data-tip={meta?.name}>
      <Icon name={meta?.icon ?? "app-window"} size={18} />
      <span className={styles.label}>{meta?.name ?? w.app}</span>
    </button>
  );
}

export function Taskbar() {
  const order = useOrder();
  // Taskbar buttons stay in open order, not z-order.
  const byOpen = [...order].sort((a, b) => (useDesktop.getState().windows[a]?.openedAt ?? 0) - (useDesktop.getState().windows[b]?.openedAt ?? 0));
  return (
    <nav className={styles.bar} aria-label="Taskbar">
      <IconButton icon="layout-grid" label="Start" kbd="Mod+K" onClick={() => useUI.getState().setPaletteOpen(true)} />
      <div className={styles.apps}>
        {byOpen.map((id) => (
          <WindowButton key={id} id={id} />
        ))}
      </div>
      <IconButton icon="list-checks" label="Jobs" kbd="Mod+J" onClick={() => useUI.getState().setTrayOpen(!useUI.getState().trayOpen)} />
      <button type="button" className={styles.showDesktop} aria-label="Show desktop" onClick={() => useDesktop.getState().showDesktop()} />
    </nav>
  );
}
