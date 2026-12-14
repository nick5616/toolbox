/**
 * The snap-layouts flyout (Phase 28 §4.4): small diagrams of halves, quarters,
 * thirds and two-thirds + one-third; clicking a zone places the window there.
 * Opens 400 ms after hovering the maximise button, and with Mod+Alt+Z.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Z } from "../layers";
import { zoneRect } from "../placement";
import { useDesktop } from "../store";
import type { WindowId } from "../types";
import { SNAP_LAYOUTS, ZONE_LABEL, useSnapLayouts } from "./snapLayouts";
import styles from "./SnapFlyout.module.css";

const FLYOUT_W = 252;

export function SnapLayoutsFlyout({ id, anchor }: { id: WindowId; anchor: HTMLElement | null }) {
  const openFor = useSnapLayouts((s) => s.openFor);
  const byKey = useSnapLayouts((s) => s.byKey);
  const hide = useSnapLayouts((s) => s.hide);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const open = openFor === id;

  useEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const r = anchor?.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const left = r ? Math.min(Math.max(8, r.right - FLYOUT_W), Math.max(8, vw - FLYOUT_W - 8)) : 8;
    setPos({ left, top: r ? r.bottom + 4 : 40 });
  }, [open, anchor]);

  useEffect(() => {
    if (!open) return;
    if (byKey) ref.current?.querySelector<HTMLElement>("button")?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      hide();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, byKey, anchor, hide]);

  if (!open || !pos) return null;

  const close = (refocus: boolean) => {
    hide();
    if (refocus) anchor?.focus();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key.startsWith("Arrow")) {
      const all = Array.from(ref.current?.querySelectorAll<HTMLElement>("button") ?? []);
      const i = all.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : i - 1;
      const t = all[(next + all.length) % all.length];
      if (t) {
        e.preventDefault();
        t.focus();
      }
    }
  };

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Snap layouts"
      className={styles.flyout}
      style={{ left: pos.left, top: pos.top, width: FLYOUT_W, zIndex: Z.flyout }}
      onKeyDown={onKeyDown}
      onPointerLeave={() => {
        if (!byKey) hide();
      }}
      data-snap-layouts
    >
      {SNAP_LAYOUTS.map((l) => (
        <div key={l.id} className={styles.layout} role="group" aria-label={l.label}>
          {l.zones.map((z) => {
            const r = zoneRect(z, { w: 100, h: 100 });
            return (
              <button
                key={z}
                type="button"
                className={styles.zone}
                style={{ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` }}
                aria-label={ZONE_LABEL[z]}
                data-tip={ZONE_LABEL[z]}
                onClick={() => {
                  useDesktop.getState().snap(id, z);
                  close(false);
                }}
              />
            );
          })}
        </div>
      ))}
    </div>,
    document.body,
  );
}
