import { useState } from "react";
import { Button, ConfirmDialog, IconButton, TextField } from "@/components";
import type { Watermark } from "@/lib/api";
import styles from "./SavedLogos.module.css";

export interface SavedLogosProps {
  logos: readonly Watermark[];
  onUse: (w: Watermark) => void;
  onRename: (id: string, name: string) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}

/** The saved logos: use one, rename it, delete it. */
export function SavedLogos({ logos, onUse, onRename, onDelete }: SavedLogosProps) {
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<Watermark | null>(null);

  const commit = async (id: string) => {
    const n = name.trim();
    setEditing("");
    if (n !== "") await onRename(id, n);
  };

  if (logos.length === 0) return <p className={styles.empty}>No saved logos yet. Find a logo and choose Save logo to keep it for the next batch.</p>;
  return (
    <>
      <ul className={styles.list} aria-label="Saved logos">
        {logos.map((w) => (
          <li key={w.id} className={styles.item}>
            <span className={styles.thumb}>{w.logo ? <img src={w.logo} alt="" /> : null}</span>
            {editing === w.id ? (
              <TextField
                aria-label="Logo name"
                size="sm"
                value={name}
                autoFocus
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => void commit(w.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commit(w.id);
                  if (e.key === "Escape") setEditing("");
                }}
              />
            ) : (
              <span className={styles.name} data-tip={`${w.name}, learned from ${w.samples} ${w.samples === 1 ? "picture" : "pictures"}`}>
                {w.name}
              </span>
            )}
            <Button size="sm" variant="secondary" onClick={() => onUse(w)} data-tip="Take this logo out of the pictures above">
              Use
            </Button>
            <IconButton
              size="sm"
              icon="pencil"
              label={`Rename ${w.name}`}
              data-tip="Rename"
              onClick={() => {
                setName(w.name);
                setEditing(w.id);
              }}
            />
            <IconButton size="sm" icon="trash-2" label={`Delete ${w.name}`} data-tip="Delete this saved logo" onClick={() => setDeleting(w)} />
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this logo?"
        body={deleting ? `"${deleting.name}" will be removed from your saved logos. Your pictures aren't touched.` : undefined}
        confirmLabel="Delete"
        tone="danger"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const id = deleting?.id;
          setDeleting(null);
          if (id) void onDelete(id);
        }}
      />
    </>
  );
}
