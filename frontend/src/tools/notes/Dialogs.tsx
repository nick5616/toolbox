import { useEffect, useState } from "react";
import { Field, Modal, Select, Spinner, TextField } from "@/components";
import { NotesService, type NoteVersion } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { TEMPLATE_CHOICES, type TemplateId } from "./templates";
import styles from "./Dialogs.module.css";

export interface NewNoteDialogProps {
  folder: string;
  onCreate: (folder: string, title: string, template: TemplateId) => Promise<boolean>;
  onClose: () => void;
  initialTemplate?: TemplateId;
}

/** New note: a title, a template and a folder. */
export function NewNoteDialog({ folder, onCreate, onClose, initialTemplate = "blank" }: NewNoteDialogProps) {
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState<TemplateId>(initialTemplate);
  const [where, setWhere] = useState(folder);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const ok = await onCreate(where.trim(), title.trim() || "Untitled", template);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal title="New note" confirmLabel={busy ? "Making…" : "Make note"} confirmDisabled={busy} onConfirm={() => void submit()} onClose={onClose}>
      <div className={styles.form}>
        <Field label="Title">{(c) => <TextField id={c.id} value={title} placeholder="Untitled" onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Template">{(c) => <Select id={c.id} value={template} options={TEMPLATE_CHOICES} onChange={setTemplate} />}</Field>
        <Field label="Folder" hint="Inside your Notes folder. Leave empty for the top.">
          {(c) => <TextField id={c.id} mono value={where} placeholder="Projects/Synth build" onChange={(e) => setWhere(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

export interface RenameDialogProps {
  path: string;
  onRename: (to: string) => Promise<boolean>;
  onClose: () => void;
}

/** Rename or move: the path is shown without .md. Links to the note are updated. */
export function RenameDialog({ path, onRename, onClose }: RenameDialogProps) {
  const [to, setTo] = useState(path.replace(/\.md$/i, ""));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const ok = await onRename(to.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal title="Rename or move" confirmLabel="Rename" confirmDisabled={busy || to.trim() === "" || to.trim() === path.replace(/\.md$/i, "")} onConfirm={() => void submit()} onClose={onClose}>
      <div className={styles.form}>
        <Field label="Name and folder" hint="Notes that link to this one are updated.">
          {(c) => <TextField id={c.id} mono value={to} onChange={(e) => setTo(e.target.value)} />}
        </Field>
      </div>
    </Modal>
  );
}

export interface VersionsDialogProps {
  path: string;
  onRestore: (text: string) => Promise<void>;
  onClose: () => void;
}

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Earlier versions of a note (kept 30 days): read one, restore it. */
export function VersionsDialog({ path, onRestore, onClose }: VersionsDialogProps) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [picked, setPicked] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let off = false;
    NotesService.Versions(path).then(
      (v) => !off && setVersions(v ?? []),
      (e: unknown) => !off && setError(toAppError(e).message),
    );
    return () => {
      off = true;
    };
  }, [path]);
  useEffect(() => {
    if (!picked) return;
    let off = false;
    NotesService.ReadVersion(path, picked).then(
      (t) => !off && setText(t),
      (e: unknown) => !off && setError(toAppError(e).message),
    );
    return () => {
      off = true;
    };
  }, [path, picked]);
  return (
    <Modal title="Earlier versions" wide confirmLabel="Restore this version" confirmDisabled={!picked || text === ""} onConfirm={() => void onRestore(text).then(onClose)} onClose={onClose}>
      <div className={styles.versions}>
        <ul className={styles.vlist} aria-label="Versions">
          {versions === null && !error && <li className={styles.note}><Spinner size={12} label="Loading" /></li>}
          {versions?.length === 0 && <li className={styles.note}>No earlier versions yet. One is kept each time a save replaces the text, for 30 days.</li>}
          {versions?.map((v) => (
            <li key={v.id}>
              <button type="button" className={`${styles.vitem} ${v.id === picked ? styles.vactive : ""}`} onClick={() => setPicked(v.id)}>
                {when(v.time)}
              </button>
            </li>
          ))}
        </ul>
        <pre className={styles.preview} aria-label="Version text">{picked ? text : "Pick a version to read it."}</pre>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </Modal>
  );
}
