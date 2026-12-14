import { useState } from "react";
import { Button, EmptyState, Icon, IconButton, TextField } from "@/components";
import { WorkbenchService, type WorkbenchAction } from "@/lib/api";
import type { OpenProject, Project } from "./useProject";
import styles from "./Workbench.module.css";

export interface PanelProps {
  project: Project;
  act: OpenProject["act"];
}

function ActionRow({ a, first, act }: { a: WorkbenchAction; first: string; act: OpenProject["act"] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(a.text);
  const save = async () => {
    setEditing(false);
    const t = text.trim();
    if (t && t !== a.text) await act((pid) => WorkbenchService.EditAction(pid, a.id, t));
    else setText(a.text);
  };
  return (
    <li className={styles.row} data-testid="action-row">
      <button
        type="button"
        role="checkbox"
        aria-checked={a.done}
        aria-label={a.done ? `Mark "${a.text}" as not done` : `Mark "${a.text}" as done`}
        className={styles.check}
        onClick={() => void act((pid) => WorkbenchService.SetActionsDone(pid, [a.id], !a.done))}
      >
        {a.done && <Icon name="check" size={12} />}
      </button>
      {editing ? (
        <TextField
          size="sm"
          autoFocus
          aria-label="Edit action"
          wrapperClassName={styles.editInput}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") {
              setText(a.text);
              setEditing(false);
            }
          }}
        />
      ) : (
        <span className={styles.text} data-done={a.done} onDoubleClick={() => setEditing(true)}>
          {a.text}
        </span>
      )}
      <span className={styles.hoverOnly}>
        <IconButton size="sm" icon="pencil" label="Edit" onClick={() => setEditing(true)} />
        {a.id !== first && !a.done && (
          <IconButton size="sm" icon="arrow-up-to-line" label="Do this next" onClick={() => void act((pid) => WorkbenchService.MoveAction(pid, a.id, first))} />
        )}
        <IconButton size="sm" icon="x" label="Remove" onClick={() => void act((pid) => WorkbenchService.RemoveActions(pid, [a.id]))} />
      </span>
    </li>
  );
}

/** The next actions checklist. */
export function ActionsPanel({ project, act }: PanelProps) {
  const [text, setText] = useState("");
  const actions = project.doc.actions;
  const open = actions.filter((a) => !a.done);
  const done = actions.length - open.length;
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    if (await act((id) => WorkbenchService.AddAction(id, t))) setText("");
  };
  return (
    <div className={styles.panel}>
      <form
        className={styles.addRow}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextField aria-label="New next action" placeholder="What's the next thing to do?" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="primary" icon="plus" disabled={!text.trim()}>
          Add
        </Button>
      </form>
      {actions.length === 0 ? (
        <EmptyState icon="list-checks" title="No next actions" body="Write the very next small step. Check it off when it's done." />
      ) : (
        <>
          <div className={styles.bar}>
            <span className={styles.muted}>
              {open.length} to do · {done} done
            </span>
            <span className={styles.grow} />
            {open.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => void act((id) => WorkbenchService.SetActionsDone(id, open.map((a) => a.id), true))}>
                Check all
              </Button>
            )}
            {done > 0 && (
              <Button size="sm" variant="ghost" onClick={() => void act((id) => WorkbenchService.ClearDone(id))}>
                Clear {done} done
              </Button>
            )}
          </div>
          <ul className={styles.list} aria-label="Next actions">
            {actions.map((a) => (
              <ActionRow key={a.id} a={a} first={open[0]?.id ?? ""} act={act} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
