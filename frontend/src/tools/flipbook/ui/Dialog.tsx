/**
 * A modal sheet in Flipbook's look (confirms, the new-flipbook form). Esc
 * closes, focus starts on the first control (or on the safe button for a
 * destructive confirm) and returns to where it was.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "@/components/cx";
import styles from "./ui.module.css";

export interface DialogProps {
  title: string;
  onClose(): void;
  actions?: ReactNode;
  width?: number;
  className?: string;
  children: ReactNode;
}

export function Dialog({ title, onClose, actions, width = 420, className, children }: DialogProps) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[data-autofocus], input, select, button:not([data-dialog-close])");
    first?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div className={styles.scrim} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(styles.dialog, className)}
        style={{ width }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <h3 id={titleId} className={styles.dialogTitle}>
          {title}
        </h3>
        <div className={styles.dialogBody}>{children}</div>
        {actions ? <div className={styles.dialogActions}>{actions}</div> : null}
      </div>
    </div>
  );
}
