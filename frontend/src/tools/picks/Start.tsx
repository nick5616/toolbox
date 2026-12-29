import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, ConfirmDialog, DropZone, EmptyState, Field, IconButton, Stepper, TextField, toast } from "@/components";
import type { ProjectInfo } from "@/lib/api";
import { formatResultDate } from "../_kit/format";
import { IMAGE_EXTS, createSession, deleteSession, listSessions, openSession, pickPictures, pictureInputs, renameSession } from "./actions";
import { DEFAULT_TARGET, baseName } from "./logic";
import styles from "./Picks.module.css";
import { openVersions, useVersions } from "./VersionsDialog";

/** The pictures waiting to become a session (a drop, a pick, a hand-off). */
interface DraftState {
  inputs: string[];
  add: (paths: readonly string[]) => void;
  clear: () => void;
}

export const useDraft = create<DraftState>((set) => ({
  inputs: [],
  add: (paths) => {
    const { ok, skipped } = pictureInputs(paths);
    if (skipped > 0) toast({ title: `Skipped ${skipped} ${skipped === 1 ? "file" : "files"} that aren't pictures`, tone: "warn" });
    if (ok.length > 0) set((s) => ({ inputs: [...new Set([...s.inputs, ...ok])] }));
  },
  clear: () => set({ inputs: [] }),
}));

/** Adds pictures to the new session (from a hand-off, a drop or a pick). */
export function addDraftPictures(paths: readonly string[]): void {
  useDraft.getState().add(paths);
}

function defaultName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Picks ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function NewSession() {
  const inputs = useDraft((s) => s.inputs);
  const [name, setName] = useState(defaultName);
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [busy, setBusy] = useState(false);
  const why = inputs.length === 0 ? "Add the pictures to go through first" : name.trim() === "" ? "Give the session a name" : "";
  const first = inputs[0];
  return (
    <div className={styles.section} data-testid="new-session">
      <div className={styles.sectionTitle}>New session</div>
      <DropZone id="picks-drop" label="Drop the pictures here" hint="A contact sheet's split pictures, a folder's worth of proofs">
        <div className={styles.actions}>
          <Button size="sm" variant="secondary" icon="plus" kbd="Mod+O" data-tip="Choose pictures from your computer" onClick={() => void pickPictures().then(addDraftPictures)}>
            Add pictures…
          </Button>
          <FromLibraryButton title="Choose pictures from Library" exts={IMAGE_EXTS} multiple onPick={addDraftPictures} />
        </div>
      </DropZone>
      <div className={styles.fileLine}>
        {inputs.length === 0 ? "No pictures yet." : `${inputs.length} ${inputs.length === 1 ? "picture" : "pictures"}${first ? `, starting with ${baseName(first)}` : ""}`}
        {inputs.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => useDraft.getState().clear()}>
            Clear
          </Button>
        )}
      </div>
      <div className={styles.newForm}>
        <Field label="Session name">{(c) => <TextField {...c} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="How many edits does your package include?">{(c) => <Stepper {...c} value={target} min={1} max={500} aria-label="Edits in the package" onChange={setTarget} />}</Field>
      </div>
      <div className={styles.actions}>
        <Button
          variant="primary"
          icon="images"
          loading={busy}
          aria-disabled={!!why || undefined}
          data-tip={why || "Start going through the pictures; they are grouped in the background"}
          onClick={async () => {
            if (why) return;
            setBusy(true);
            const ok = await createSession(name, inputs, target);
            setBusy(false);
            if (ok) useDraft.getState().clear();
          }}
        >
          Start
        </Button>
      </div>
    </div>
  );
}

/** The sessions list and the new-session form: where Picks starts. */
export function Start() {
  const [sessions, setSessions] = useState<ProjectInfo[] | null>(null);
  const [renaming, setRenaming] = useState("");
  const [renameTo, setRenameTo] = useState("");
  const [deleting, setDeleting] = useState<ProjectInfo | null>(null);
  const reload = useCallback(() => void listSessions().then(setSessions, () => setSessions([])), []);
  const restored = useVersions((v) => v.restored);
  useEffect(reload, [reload, restored]);
  return (
    <div className={styles.start} data-testid="start">
      <NewSession />
      <div className={styles.section}>
        <div className={styles.sectionTitle}>Sessions</div>
        {sessions === null ? (
          <div className={styles.hint}>Loading…</div>
        ) : sessions.length === 0 ? (
          <EmptyState icon="images" title="No sessions yet" body="Go through a shoot by setup, pick, compare and narrow to the number your package includes, then send the list to the photographer." />
        ) : (
          sessions.map((s) => (
            <div key={s.id} className={styles.sessionRow}>
              {renaming === s.id ? (
                <TextField
                  autoFocus
                  aria-label="Session name"
                  value={renameTo}
                  onChange={(e) => setRenameTo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setRenaming("");
                    if (e.key === "Enter" && renameTo.trim()) {
                      void renameSession(s.id, renameTo.trim()).then(() => {
                        setRenaming("");
                        reload();
                      });
                    }
                  }}
                />
              ) : (
                <>
                  <span className={styles.sessionName}>{s.name}</span>
                  <span className={styles.hint}>
                    {s.items} {s.items === 1 ? "picture" : "pictures"} · {formatResultDate(s.updatedAt)}
                  </span>
                  <Button size="sm" variant="secondary" data-tip="Continue this session" onClick={() => void openSession(s.id)}>
                    Open
                  </Button>
                  <IconButton
                    size="sm"
                    icon="pencil"
                    label="Rename"
                    onClick={() => {
                      setRenaming(s.id);
                      setRenameTo(s.name);
                    }}
                  />
                  <IconButton size="sm" icon="history" label="Versions…" onClick={() => openVersions(s.id, s.name)} />
                  <IconButton size="sm" icon="trash-2" label="Delete session" onClick={() => setDeleting(s)} />
                </>
              )}
            </div>
          ))
        )}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this session?"
        body={`"${deleting?.name ?? ""}" and your picks, ratings and notes are removed. The pictures themselves are not touched.`}
        confirmLabel="Delete"
        tone="danger"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const s = deleting;
          setDeleting(null);
          if (s) void deleteSession(s.id).then(reload);
        }}
      />
    </div>
  );
}
