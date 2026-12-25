import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { ToolGlyph } from "./glyphs/ToolGlyph";
import { cx } from "./cx";
import styles from "./DropZone.module.css";

export interface DropZoneProps {
  /**
   * Required, unique element id. Wails reports the drop target by this id, so
   * the owning module can tell which zone received the files.
   */
  id: string;
  /** Primary text (default "Drop files here"). */
  label?: ReactNode;
  hint?: ReactNode;
  icon?: string;
  /** A tool id: its drawing in place of the icon, for a page that is waiting for its first file. */
  tool?: string;
  /** Extra content (e.g. a "Browse" button). */
  children?: ReactNode;
  className?: string;
}

/**
 * Local file drop target for module UIs. The `data-file-drop-target`
 * attribute makes Wails treat it as a target; while a drag is over it Wails
 * adds the `file-drop-target-active` class, which is styled here.
 */
export function DropZone({ id, label = "Drop files here", hint, icon = "arrow-down-to-line", tool, children, className }: DropZoneProps) {
  return (
    <div id={id} data-file-drop-target="" data-tip="Drop files here from your computer, or use the choose button if there is one" className={cx(styles.zone, tool && styles.big, className)}>
      {tool ? <ToolGlyph id={tool} size={92} className={styles.picture} /> : <Icon name={icon} size={20} className={styles.icon} />}
      <div className={styles.label}>{label}</div>
      {hint && <div className={styles.hint}>{hint}</div>}
      {children}
    </div>
  );
}
