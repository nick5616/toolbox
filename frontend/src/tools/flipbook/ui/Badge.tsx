/**
 * A small status pill. `kind="live"` is the red "Camera on" / "Mic on" badge
 * (Phase 22 SPEC §0.2): shown on the hinge and in the tool header for as long
 * as a stream is live, so you can always see it.
 */
import type { ReactNode } from "react";
import { cx } from "@/components/cx";
import styles from "./ui.module.css";

export interface BadgeProps {
  /** "live" = red, a stream is on; "warn" and "bad" tint the text; "neutral" is a plain counter. */
  kind?: "neutral" | "live" | "warn" | "bad";
  /** The tooltip. */
  tip: string;
  className?: string;
  children: ReactNode;
}

export function Badge({ kind = "neutral", tip, className, children }: BadgeProps) {
  return (
    <span role={kind === "live" ? "status" : undefined} data-tip={tip} className={cx(styles.badge, kind === "live" && styles.live, kind === "warn" && styles.warn, kind === "bad" && styles.bad, className)}>
      {children}
    </span>
  );
}
