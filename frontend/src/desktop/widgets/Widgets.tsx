/**
 * The widget column (Phase 28 §8.2): a 320 px column at the desktop's right
 * when the desktop area is at least 1280 px wide. Narrower, the same stack
 * lives in the taskbar's Today flyout. Windows cover it like any desktop.
 * Files dropped on it open the chooser (it is part of the empty desktop).
 */
import { useDesktop } from "../store";
import { usePrefs } from "../prefs";
import { DESKTOP_DROP_ID } from "@/shell/dropRouting";
import { anyWidgetOn, WIDGET_COLUMN_MIN_AREA } from "./model";
import { WidgetStack } from "./Today";
import styles from "./Widgets.module.css";

export function Widgets() {
  const wide = useDesktop((s) => s.area.w >= WIDGET_COLUMN_MIN_AREA);
  const any = usePrefs((s) => anyWidgetOn(s.widgets));
  if (!wide || !any) return null;
  return (
    <aside id={`${DESKTOP_DROP_ID}:widgets`} className={`${styles.column} on-shell`} data-region="widgets" data-file-drop-target aria-label="Widgets">
      <WidgetStack />
    </aside>
  );
}
