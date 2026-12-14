/**
 * The frame every widget shares (Phase 28 §8.2): a header with its title, an
 * optional count and a ⋯ menu (hide, move up, move down). A widget with
 * nothing to show passes `empty` and collapses to the header.
 */
import type { ReactNode } from "react";
import { Icon, MenuButton, cx } from "@/components";
import { usePrefs, type WidgetId } from "../prefs";
import { hideWidget, shiftWidget, WIDGET_META } from "./model";
import styles from "./Widgets.module.css";

export interface WidgetFrameProps {
  id: WidgetId;
  empty: boolean;
  /** A small badge in the header (waiting items, running jobs). */
  count?: number;
  children?: ReactNode;
}

export function WidgetFrame({ id, empty, count, children }: WidgetFrameProps) {
  const meta = WIDGET_META[id];
  const widgets = usePrefs((s) => s.widgets);
  const on = widgets.filter((w) => w.on);
  const at = on.findIndex((w) => w.id === id);
  return (
    <section className={cx(styles.widget, "forge-chrome", "forge-sheen", empty && styles.empty)} aria-label={meta.title} data-widget={id} data-empty={empty ? "" : undefined}>
      <header className={styles.head}>
        <Icon name={meta.icon} size={14} className={styles.headIcon} />
        <h3 className={styles.title} data-tip={meta.tip}>
          {meta.title}
        </h3>
        {count && count > 0 ? <span className={cx(styles.count, (id === "needs" || id === "inbox") && "forge-pulse")}>{count}</span> : null}
        <MenuButton
          label={`${meta.title} options`}
          icon="ellipsis"
          size="sm"
          variant="ghost"
          tip="Hide or move this widget"
          items={() => [
            { id: "hide", label: "Hide", icon: "eye-off", onSelect: () => hideWidget(id) },
            { id: "up", label: "Move up", icon: "chevron-up", disabled: at <= 0, onSelect: () => shiftWidget(id, -1) },
            { id: "down", label: "Move down", icon: "chevron-down", disabled: at < 0 || at >= on.length - 1, onSelect: () => shiftWidget(id, 1) },
          ]}
        />
      </header>
      {empty ? null : <div className={styles.body}>{children}</div>}
    </section>
  );
}
