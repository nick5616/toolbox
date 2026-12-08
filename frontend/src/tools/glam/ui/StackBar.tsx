/**
 * The one-line bar over the carousel (SPEC §7.2): the Stack chips (drag to reorder, × to remove, Alt+←/→ from the
 * keyboard), the "Stack is full" note, the Edited marker and the launchers of Made and Photos.
 */
import { useState, type DragEvent, type KeyboardEvent } from "react";
import { Icon, useClickIn } from "@/components";
import { effectiveOf, lookLabel } from "../doc";
import { useGlam } from "../store";
import styles from "./glam.module.css";

export const PHOTOS_ID = "glam-photos";
export const MADE_ID = "glam-made";

const NOTE: Record<string, string> = {
  stickers: "stickers",
  paint: "face paint",
  fx: "sparkles",
  reactions: "reactions",
};

export function StackBar() {
  const selected = useGlam((s) => s.selected);
  const doc = useGlam((s) => s.docs[s.selected]);
  const photos = useGlam((s) => s.photos.length);
  const unstack = useGlam((s) => s.unstack);
  const reorder = useGlam((s) => s.reorderStack);
  const { open } = useClickIn();
  const [over, setOver] = useState(-1);
  const [from, setFrom] = useState(-1);
  const stack = doc?.stack ?? [];
  const eff = doc ? effectiveOf(doc) : null;
  const trimmed = eff?.trimmed ?? [];

  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    setOver(-1);
    if (from >= 0) reorder(from, to);
    setFrom(-1);
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      reorder(i, i + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      unstack(i);
    }
  };

  return (
    <div className={styles.barRow}>
      <div className={styles.stackChips} role="list" aria-label="Stack">
        {stack.length > 1 && (
          <>
            <span className={styles.stackLabel}>Stack</span>
            {stack.map((l, i) => (
              <span
                key={l.id}
                role="listitem"
                tabIndex={0}
                draggable
                data-glam-own-keys
                className={`${styles.stackChip} ${over === i ? styles.stackChipOver : ""}`}
                aria-label={`${l.name}, ${i + 1} of ${stack.length}. Alt and the arrow keys move it, Delete removes it.`}
                data-tip="Drag to reorder. Later looks go on top."
                onDragStart={(e) => {
                  setFrom(i);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/x-glam-stack", String(i));
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(i);
                }}
                onDragLeave={() => setOver(-1)}
                onDrop={(e) => onDrop(e, i)}
                onDragEnd={() => {
                  setOver(-1);
                  setFrom(-1);
                }}
                onKeyDown={(e) => onKey(e, i)}
              >
                {l.name}
                <button type="button" className={styles.chipX} aria-label={`Remove ${l.name} from the stack`} data-tip="Take this look off the stack" onClick={() => unstack(i)}>
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </>
        )}
        {trimmed.length > 0 && stack.length > 1 && (
          <span className={styles.stackNote} role="status">
            Stack is full: the oldest {trimmed.map((t) => NOTE[t] ?? t).join(", ")} were dropped
          </span>
        )}
      </div>
      {doc?.edited && (
        <span className={styles.edited} data-testid="edited-label">
          <Icon name="pencil" size={13} /> {lookLabel(doc)}
        </span>
      )}
      <button type="button" className={styles.barBtn} data-tip="Results Glam made, this session and before" onClick={() => open(MADE_ID)}>
        <Icon name="check" size={13} /> Made
      </button>
      <button type="button" className={styles.barBtn} disabled={!selected} data-tip="The photos you added. Each keeps its own look." onClick={() => open(PHOTOS_ID)}>
        <Icon name="images" size={13} /> Photos ({photos})
      </button>
    </div>
  );
}
