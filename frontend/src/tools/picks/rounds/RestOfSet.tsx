/** "Show the rest of this set": the photos you didn't like in Round 1, to remind you of context. Read-only. */
import { useEffect } from "react";
import { IconButton } from "@/components";
import type { Doc } from "../logic";
import { Wall } from "../wall/Wall";
import styles from "./RoundsScreen.module.css";

const none = (): 0 => 0;

export function RestOfSet({ items, doc, onClose }: { items: number[]; doc: Doc; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [onClose]);
  return (
    <div className={styles.overlay} role="dialog" aria-label="The rest of this set" data-testid="rest-of-set">
      <div className={styles.overlayBar}>
        <span>The rest of this set, as you left it in round 1 (look only)</span>
        <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
      </div>
      <div className={styles.overlayWall}>
        <Wall items={items} doc={doc} marks={none} mode="like" rows={3} readOnly onVote={() => undefined} keysOff />
      </div>
    </div>
  );
}
