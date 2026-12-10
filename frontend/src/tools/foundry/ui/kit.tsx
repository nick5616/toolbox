/**
 * Obelisk's small kit (Phase 26 SPEC §8.1): glow chips, tablets and panels.
 * Frozen props after Wave 0 (F5 may restyle kit.module.css). For buttons,
 * fields, menus and switches use the app's components: tokens.css re-points
 * their colours inside [data-design="foundry"].
 */
import type { ReactNode } from "react";
import styles from "./kit.module.css";

/** A light: one per stage family (tokens.css), or plain. */
export type Tone = "ichor" | "aether" | "verdigris" | "sunstone" | "ember" | "pearl" | "plain";

const cx = (...c: Array<string | false | undefined>) => c.filter(Boolean).join(" ");

/** A small rounded label lit in a tone. */
export function Chip({ tone = "plain", title, children, className }: { tone?: Tone; title?: string; children: ReactNode; className?: string }) {
  return (
    <span className={cx(styles.chip, className)} data-tone={tone} title={title}>
      {children}
    </span>
  );
}

/** A glowing tablet: callouts, banners, questions, notes. */
export function Tablet({
  tone = "plain",
  title,
  icon,
  actions,
  children,
  className,
}: {
  tone?: Tone;
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx(styles.tablet, className)} data-tone={tone}>
      {(title || icon || actions) && (
        <header className={styles.tabletHead}>
          {icon}
          {title && <span className={styles.tabletTitle}>{title}</span>}
          {actions && <span className={styles.tabletActions}>{actions}</span>}
        </header>
      )}
      {children && <div className={styles.tabletBody}>{children}</div>}
    </section>
  );
}

/** A raised stone panel (no border inside a border: use one per region). */
export function Panel({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section className={cx(styles.panel, className)} aria-label={label}>
      {children}
    </section>
  );
}

/** An empty state: one line and an optional action. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <p className={styles.emptyTitle}>{title}</p>
      {children}
    </div>
  );
}

/** Money as the header shows it. */
export function usd(v: number): string {
  if (v === 0) return "$0";
  if (v < 0.01) return "<$0.01";
  return `$${v.toFixed(v < 10 ? 2 : 0)}`;
}

/** Tokens in k/M. */
export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** A duration in ms as "4 s", "3 min", "1 h 5 min". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
