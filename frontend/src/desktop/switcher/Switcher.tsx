/**
 * The switcher overlay (Phase 28 §10): one card per window, most recent first.
 * A card shows the app's icon, its title, the document, and a live job line.
 * DesktopShell mounts `<Switcher />` once.
 */
import { useEffect, useRef } from "react";
import { cx, ToolGlyph } from "@/components";
import { useModules } from "@/state/modules";
import { appMeta } from "../apps";
import { Z } from "../layers";
import { useDesktop } from "../store";
import type { WindowId } from "../types";
import { useAppJobs } from "../window/SleepingCard";
import { useSwitcher } from "./switcherStore";
import styles from "./Switcher.module.css";

/** One line about the app's jobs: "Exporting… 42 %" or "2 jobs running". */
export function jobLine(jobs: { title: string; progress: number }[]): string {
  const first = jobs[0];
  if (!first) return "";
  if (jobs.length > 1) return `${jobs.length} jobs running`;
  const name = first.title || "Working";
  return first.progress >= 0 ? `${name} · ${Math.round(first.progress * 100)}%` : name;
}

function Card({ id, selected, domId, onPick, onHover }: { id: WindowId; selected: boolean; domId: string; onPick: () => void; onHover: () => void }) {
  const w = useDesktop((s) => s.windows[id]);
  const byId = useModules((s) => s.byId);
  const jobs = useAppJobs(w?.app ?? id);
  if (!w) return null;
  const meta = appMeta(w.app, byId);
  const state = !w.awake ? "Asleep" : ""; // §24: every app but the one on screen is "minimised"; that isn't news
  const line = jobLine(jobs);
  return (
    <button
      type="button"
      id={domId}
      role="option"
      aria-selected={selected}
      className={cx(styles.card, selected && styles.selected)}
      onClick={onPick}
      onMouseEnter={onHover}
      tabIndex={-1}
      data-switcher-card={id}
    >
      <ToolGlyph id={w.app} icon={meta?.icon} size={52} className={styles.icon} />
      <span className={styles.title}>{meta?.name ?? w.app}</span>
      <span className={styles.doc}>{w.doc ? `${w.doc.name}${w.doc.dirty ? " •" : ""}` : " "}</span>
      <span className={styles.job}>{line || state || " "}</span>
    </button>
  );
}

export function Switcher() {
  const open = useSwitcher((s) => s.open);
  const ids = useSwitcher((s) => s.ids);
  const index = useSwitcher((s) => s.index);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open, index]);

  if (!open) return null;
  return (
    <div className={styles.scrim} style={{ zIndex: Z.switcher }} onMouseDown={(e) => e.target === e.currentTarget && useSwitcher.getState().cancel()} data-switcher>
      <div ref={listRef} role="listbox" aria-label="Open windows" aria-activedescendant={`switcher-${index}`} className={cx(styles.list, "forge-chrome")}>
        {ids.map((id, i) => (
          <Card key={id} id={id} domId={`switcher-${i}`} selected={i === index} onPick={() => useSwitcher.getState().commit(i)} onHover={() => useSwitcher.getState().setIndex(i)} />
        ))}
      </div>
    </div>
  );
}
