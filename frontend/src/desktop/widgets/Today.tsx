/**
 * The widgets as one stack (Phase 28 §8.2): the desktop's column renders it
 * wide, the taskbar's Today flyout renders it `compact`. The widgets and their
 * order come from `usePrefs().widgets`.
 */
import { cx } from "@/components";
import { usePrefs, type WidgetId } from "../prefs";
import { ContinueWidget } from "./ContinueWidget";
import { JobsWidget } from "./JobsWidget";
import { ActionsWidget, InboxWidget, LaterWidget, ResurfaceWidget } from "./MindWidgets";
import { NeedsWidget } from "./NeedsWidget";
import { NextWidget } from "./NextWidget";
import { ResultsWidget } from "./ResultsWidget";
import styles from "./Widgets.module.css";

const WIDGETS: Record<WidgetId, () => React.JSX.Element | null> = {
  jobs: JobsWidget,
  needs: NeedsWidget,
  results: ResultsWidget,
  continue: ContinueWidget,
  next: NextWidget,
  inbox: InboxWidget,
  actions: ActionsWidget,
  later: LaterWidget,
  resurface: ResurfaceWidget,
};

export function WidgetStack({ compact = false }: { compact?: boolean }) {
  const widgets = usePrefs((s) => s.widgets);
  return (
    <div className={cx(styles.stack, compact && styles.compact)} data-widget-stack aria-label="Widgets" role="group">
      {widgets
        .filter((w) => w.on)
        .map((w) => {
          const Widget = WIDGETS[w.id];
          return <Widget key={w.id} />;
        })}
    </div>
  );
}
