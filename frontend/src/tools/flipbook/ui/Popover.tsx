/**
 * An anchored popover (the size, tone and ink pickers at 960 × 600, the
 * export sheet's helpers). It renders inside its positioned container (the
 * tool root), so it inherits the Flipbook tokens and needs no portal. Esc and
 * a click outside close it; Esc returns focus to the anchor.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "@/components/cx";
import { Button } from "./Button";
import styles from "./ui.module.css";

export interface PopoverProps {
  open: boolean;
  title: string;
  /** The element it opens from (it sits below it, or above when there's no room). */
  anchor: HTMLElement | null;
  onClose(): void;
  width?: number;
  maxHeight?: number;
  className?: string;
  children: ReactNode;
}

const MARGIN = 8;

export function Popover({ open, title, anchor, onClose, width = 280, maxHeight = 420, className, children }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    if (!open) return;
    const el = ref.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent || !anchor) {
      setPos({ right: MARGIN, top: MARGIN, width, maxHeight });
      return;
    }
    const pr = parent.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const w = Math.min(width, Math.max(160, pr.width - MARGIN * 2));
    const left = Math.max(MARGIN, Math.min(ar.left - pr.left, pr.width - w - MARGIN));
    const roomBelow = pr.bottom - ar.bottom - MARGIN * 2;
    const below = roomBelow >= Math.min(maxHeight, 200) || ar.top - pr.top < roomBelow;
    const mh = Math.max(120, Math.min(maxHeight, below ? roomBelow : ar.top - pr.top - MARGIN * 2));
    setPos(below ? { left, top: ar.bottom - pr.top + MARGIN, width: w, maxHeight: mh } : { left, bottom: pr.bottom - ar.top + MARGIN, width: w, maxHeight: mh });
  }, [open, anchor, width, maxHeight]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor?.focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, anchor, onClose]);

  if (!open) return null;
  return (
    <div ref={ref} role="dialog" aria-label={title} className={cx(styles.popover, className)} style={pos}>
      <div className={styles.popHead}>
        <span>{title}</span>
        <Button icon="x" tip={`Close ${title}`} variant="ghost" onClick={onClose} />
      </div>
      <div className={styles.popBody}>{children}</div>
    </div>
  );
}
