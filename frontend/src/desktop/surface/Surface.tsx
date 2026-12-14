/**
 * The desktop surface (Phase 28 §8.1). W0 stub: the wallpaper, and a click on
 * it focuses the desktop. W3 replaces it (shortcuts, selection, context menu,
 * picture wallpaper, drops).
 */
import { useDesktop } from "../store";
import styles from "./Surface.module.css";

export function Surface() {
  return <div className={styles.surface} onPointerDown={() => useDesktop.getState().focusDesktop()} />;
}
