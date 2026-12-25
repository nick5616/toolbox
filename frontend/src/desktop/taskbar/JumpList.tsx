/**
 * A taskbar button's right-click menu (Phase 28 §6.1): the app's recent
 * results (draggable, double-click opens), its recent projects, and Pin,
 * Add to desktop, Pop out and Close.
 */
import { useEffect, useRef } from "react";
import { Icon, toast, ToolGlyph } from "@/components";
import { LibraryService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { startPathsDrag } from "@/lib/fileDrag";
import { openTool } from "@/lib/openTool";
import { appMeta, windowIdOf } from "../apps";
import { usePrefs, type DesktopShortcut } from "../prefs";
import { useDesktop } from "../store";
import { useWindowProjects, useWindowResults } from "./hooks";
import type { TaskbarItem } from "./model";
import styles from "./Taskbar.module.css";

const fail = (e: unknown) => toast({ tone: "danger", title: toAppError(e).message });

/** The first free grid cell, filling down the columns from the top left (the desktop's own order). */
export function nextFreeCell(shortcuts: readonly Pick<DesktopShortcut, "col" | "row">[], rows: number): { col: number; row: number } {
  const taken = new Set(shortcuts.map((s) => `${s.col},${s.row}`));
  const h = Math.max(1, rows);
  for (let col = 0; col < 200; col++) for (let row = 0; row < h; row++) if (!taken.has(`${col},${row}`)) return { col, row };
  return { col: 0, row: 0 };
}

export function addToDesktop(app: string): void {
  const { shortcuts, setShortcuts } = usePrefs.getState();
  if (shortcuts.some((s) => s.kind === "tool" && windowIdOf(s.id) === windowIdOf(app))) return;
  const rows = Math.floor(useDesktop.getState().area.h / 84);
  setShortcuts([...shortcuts, { kind: "tool", id: app, label: "", ...nextFreeCell(shortcuts, rows) }]);
}

export function pinApp(item: TaskbarItem, on: boolean): void {
  const { pins, setPins } = usePrefs.getState();
  if (on) setPins([...pins, item.app]);
  else setPins(pins.filter((p) => windowIdOf(p) !== item.id));
}

export function JumpList({ item, x, y, onClose }: { item: TaskbarItem; x: number; y: number; onClose: () => void }) {
  const meta = appMeta(item.app);
  const ref = useRef<HTMLDivElement>(null);
  const results = useWindowResults(item.id, 5);
  const projects = useWindowProjects(item.id, 5, true);
  const onDesktop = usePrefs((s) => s.shortcuts.some((sc) => sc.kind === "tool" && windowIdOf(sc.id) === item.id));

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const run = (fn: () => void | Promise<unknown>) => () => {
    onClose();
    void Promise.resolve(fn()).catch(fail);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const running = item.running;
  const left = Math.max(8, Math.min(window.innerWidth - 248, x - 120));

  return (
    <div ref={ref} className={styles.jump} role="menu" aria-label={`${meta?.name ?? item.app} jump list`} style={{ left, bottom: Math.max(0, window.innerHeight - y) + 8 }} onKeyDown={onKey} data-testid="taskbar-jumplist">
      <div className={styles.jumpHead}>
        <ToolGlyph id={item.app} icon={meta?.icon} size={18} />
        {meta?.name ?? item.app}
      </div>
      {results.length > 0 && <div className={styles.jumpLabel}>Recent results</div>}
      {results.map((o) => (
        <button
          key={o.id}
          type="button"
          role="menuitem"
          className={styles.jumpItem}
          draggable
          data-tip={`${o.path} (drag it into a tool; double-click opens it)`}
          onDragStart={(e) => startPathsDrag(e, [o.path])}
          onDoubleClick={run(() => LibraryService.Open(o.id))}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            run(() => LibraryService.Open(o.id))();
          }}
          onClick={run(() => LibraryService.Reveal(o.id))}
        >
          <Icon name={o.kind === "audio" ? "music" : o.kind === "video" ? "film" : "file"} size={14} />
          <span className={styles.jumpName}>{o.name}</span>
        </button>
      ))}
      {projects.length > 0 && <div className={styles.jumpLabel}>Recent projects</div>}
      {projects.map((p) => (
        <button key={p.id} type="button" role="menuitem" className={styles.jumpItem} onClick={run(() => openTool(p.moduleId, [], { project: { id: p.id } }))}>
          <Icon name="folder-open" size={14} />
          <span className={styles.jumpName}>{p.name}</span>
        </button>
      ))}
      {(results.length > 0 || projects.length > 0) && <hr className={styles.jumpSep} />}
      <button type="button" role="menuitem" className={styles.jumpItem} onClick={run(() => pinApp(item, !item.pinned))}>
        <Icon name={item.pinned ? "pin-off" : "pin"} size={14} />
        <span className={styles.jumpName}>{item.pinned ? "Unpin from taskbar" : "Pin to taskbar"}</span>
      </button>
      <button type="button" role="menuitem" className={styles.jumpItem} aria-disabled={onDesktop || undefined} onClick={onDesktop ? undefined : run(() => addToDesktop(item.app))} data-tip={onDesktop ? "Already on the desktop" : undefined}>
        <Icon name="layout-grid" size={14} />
        <span className={styles.jumpName}>Add to desktop</span>
      </button>
      {running && !item.popped && (
        <button type="button" role="menuitem" className={styles.jumpItem} onClick={run(() => useDesktop.getState().popOut(item.id))}>
          <Icon name="external-link" size={14} />
          <span className={styles.jumpName}>Pop out</span>
        </button>
      )}
      {running && (
        <button type="button" role="menuitem" className={styles.jumpItem} onClick={run(() => useDesktop.getState().requestClose(item.id))}>
          <Icon name="x" size={14} />
          <span className={styles.jumpName}>Close</span>
        </button>
      )}
    </div>
  );
}
