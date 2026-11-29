/**
 * Flipbook (Phase 22): the shelf. Wave 0 placeholder so the tool opens and
 * the shell, palette and pop-out plumbing can be exercised; F4 replaces it
 * with the shelf (cards, start tiles, drop zone) and the two-screen studio.
 */
import type { ToolViewProps } from "@/lib/toolActions";
import { Button } from "./ui";
import { flipbookWorkspace as ws } from "./workspace";
import "./ui/tokens.css";
import styles from "./FlipbookView.module.css";

export default function FlipbookView(_props: ToolViewProps) {
  ws.useHost();
  return (
    <div data-design="flipbook" className={styles.root}>
      <h2 className={styles.title}>Your flipbooks</h2>
      <p className={styles.hint}>Draw frame by frame, or shoot stop-motion, then add sound and export. The shelf is coming together.</p>
      <Button icon="book-open" variant="primary" tip="Start a new flipbook" disabled reason="Not built yet">
        New flipbook
      </Button>
    </div>
  );
}
