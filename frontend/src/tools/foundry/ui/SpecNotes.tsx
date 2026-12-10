/** Pinned notes on a spec: the saved ones under a block, and the box that adds one (SPEC §9.2). */
import { useState } from "react";
import { Button, IconButton, TextArea } from "@/components";
import styles from "./SpecTab.module.css";

export interface NoteView {
  key: string | number;
  text: string;
}

/** Notes pinned to one anchor: margin on a wide window, under the block on a narrow one (CSS decides). */
export function NoteStack({ notes, onRemove }: { notes: readonly NoteView[]; onRemove?: (key: string | number) => void }) {
  if (notes.length === 0) return null;
  return (
    <div className={styles.notes} role="group" aria-label="Notes on this block">
      {notes.map((n) => (
        <div key={n.key} className={styles.note}>
          <span className={styles.noteText}>{n.text}</span>
          {onRemove && <IconButton size="sm" variant="ghost" icon="x" label="Remove note" onClick={() => onRemove(n.key)} />}
        </div>
      ))}
    </div>
  );
}

/** The box that appears when a pin is clicked. */
export function NoteEditor({ onSave, onCancel, label = "Note" }: { onSave: (text: string) => void; onCancel: () => void; label?: string }) {
  const [text, setText] = useState("");
  const empty = text.trim() === "";
  return (
    <div className={styles.notes} role="group" aria-label="New note">
      <div className={styles.editor}>
        <TextArea
          autoFocus
          minRows={2}
          maxRows={8}
          value={text}
          placeholder="What should change here?"
          aria-label={label}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onCancel();
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !empty) {
              e.preventDefault();
              onSave(text.trim());
            }
          }}
        />
        <div className={styles.editorActions}>
          <Button size="sm" variant="primary" disabled={empty} title={empty ? "Write a note first" : undefined} onClick={() => onSave(text.trim())}>
            Add note
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
