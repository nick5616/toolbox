/**
 * A panel rising from the taskbar (Activity, Today). Closes on Escape and on a
 * press outside it (a press on its own trigger is the trigger's business:
 * mark the trigger `data-flyout-trigger`). Never covers a modal: it sits below
 * the modal layer.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "@/components";
import { usePrefs } from "../prefs";
import styles from "./Flyout.module.css";

export interface FlyoutProps {
  label: string;
  onClose: () => void;
  /** Where it anchors horizontally. */
  side?: "right" | "left";
  /** Width in px. */
  width?: number;
  className?: string;
  children: ReactNode;
  testId?: string;
}

export function Flyout({ label, onClose, side = "right", width = 440, className, children, testId }: FlyoutProps) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = usePrefs((s) => s.reduceMotion);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || ref.current?.contains(t) || t.closest("[data-flyout-trigger]")) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", onKey);
    // A flyout never covers a modal: when one opens, it steps aside.
    const isModal = (n: Node) => n instanceof Element && n.getAttribute("data-region") !== "flyout" && (n.matches('[aria-modal="true"]') || !!n.querySelector('[aria-modal="true"]'));
    const mo =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver((records) => {
            if (records.some((r) => Array.from(r.addedNodes).some(isModal))) onClose();
          });
    mo?.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo?.disconnect();
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className={cx(styles.flyout, "forge-chrome", side === "left" ? styles.left : styles.right, className)}
      role="dialog"
      aria-modal="false"
      aria-label={label}
      data-region="flyout"
      data-reduce-motion={reduce ? "true" : undefined}
      data-testid={testId}
      style={{ width }}
    >
      {children}
    </div>
  );
}
