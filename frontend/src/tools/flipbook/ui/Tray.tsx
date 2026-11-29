/** A tray: a floating group of controls (the tools, the inks, the hinge). Phase 22 SPEC §3.1. */
import type { ReactNode } from "react";
import { cx } from "@/components/cx";
import styles from "./ui.module.css";

export interface TrayProps {
  /** The toolbar's accessible name ("Tools", "Inks"). */
  label: string;
  vertical?: boolean;
  className?: string;
  children: ReactNode;
}

export function Tray({ label, vertical, className, children }: TrayProps) {
  return (
    <div role="toolbar" aria-label={label} aria-orientation={vertical ? "vertical" : "horizontal"} className={cx(styles.tray, vertical && styles.vertical, className)}>
      {children}
    </div>
  );
}

/** A thin divider between groups inside a tray. */
export function TraySeparator() {
  return <span className={styles.sep} role="separator" aria-hidden="true" />;
}
