import type { ReactNode } from "react";
import { useAppWindow } from "@/desktop/window/context";
import { useModules } from "@/state/modules";
import { ToolGlyph } from "./glyphs/ToolGlyph";
import { Icon } from "./Icon";
import { cx } from "./cx";
import styles from "./EmptyState.module.css";

export interface EmptyStateProps {
  /** Icon name (see IconName). */
  icon?: string;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  /** `lg` uses the 28px hero title (empty and coming-soon screens). */
  size?: "md" | "lg";
  className?: string;
}

export function EmptyState({ icon, title, body, action, size = "md", className }: EmptyStateProps) {
  // the empty page of a tool shows the tool; an empty corner of it keeps its small icon
  const app = useAppWindow()?.app ?? "";
  const own = useModules((s) => s.byId[app]?.icon);
  const drawn = !!app && (size === "lg" || (!!icon && icon === own));
  return (
    <div className={cx(styles.root, styles[size], className)}>
      {icon && (
        <span className={cx(styles.iconWrap, drawn && styles.drawn)}>
          {drawn ? <ToolGlyph id={app} icon={own} size={size === "lg" ? 104 : 76} /> : <Icon name={icon} size={size === "lg" ? 28 : 22} />}
        </span>
      )}
      <h2 className={styles.title}>{title}</h2>
      {body && <p className={styles.body}>{body}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
