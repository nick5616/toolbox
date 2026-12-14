/**
 * The macOS drag strip (Phase 28 §5.6): the top 32 px of the desktop area is an
 * OS drag region that holds the traffic lights. Normal windows can't go above
 * it; a maximised window's title bar takes it over. Renders nothing elsewhere.
 *
 * DesktopShell mounts it inside the windows layer (the architect adds that
 * line); it sits below every window.
 */
import { isMac } from "@/lib/platform";
import { MAC_STRIP } from "../placement";
import styles from "./MacStrip.module.css";

export function MacStrip({ force = false }: { force?: boolean }) {
  if (!isMac && !force) return null;
  return <div className={styles.strip} style={{ height: MAC_STRIP }} data-mac-strip aria-hidden="true" />;
}
