import { useMemo, useState } from "react";
import { Button } from "@/components/Button";
import { TextArea } from "@/components/TextArea";
import { toast } from "@/components/toast";
import { FoundryService, type FoundryLesson } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useFoundry } from "@/foundry/state";
import { Chip, Empty, Panel } from "./kit";
import styles from "./playbook.module.css";

/** Accepted lessons kept per scope (SPEC §10.2); older ones fold into a summary. */
export const LESSON_CAP = 30;

export interface LessonGroup {
  key: string;
  title: string;
  lessons: FoundryLesson[];
}

/** Accepted lessons by scope: global first, then each project by name. */
export function groupAccepted(lessons: readonly FoundryLesson[], projectName: (id: string) => string): LessonGroup[] {
  const accepted = lessons.filter((l) => l.status === "accepted");
  const global = accepted.filter((l) => l.scope === "global");
  const out: LessonGroup[] = global.length > 0 ? [{ key: "global", title: "All projects", lessons: global }] : [];
  const byProject = new Map<string, FoundryLesson[]>();
  for (const l of accepted.filter((x) => x.scope !== "global")) byProject.set(l.projectId, [...(byProject.get(l.projectId) ?? []), l]);
  const projects = [...byProject.entries()].map(([id, ls]) => ({ key: id, title: projectName(id), lessons: ls }));
  projects.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  return [...out, ...projects];
}

function Proposed({ lesson, projectName, onDone }: { lesson: FoundryLesson; projectName: (id: string) => string; onDone: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(lesson.text);
  const [busy, setBusy] = useState(false);
  const decide = async (status: "accepted" | "dismissed") => {
    setBusy(true);
    try {
      await FoundryService.DecideLesson(lesson.id, status, status === "accepted" ? text.trim() : "");
      await onDone();
    } catch (e) {
      toast({ title: status === "accepted" ? "Couldn't accept the lesson" : "Couldn't dismiss the lesson", description: toAppError(e).message, tone: "danger" });
      setBusy(false);
    }
  };
  const edited = text.trim() !== lesson.text.trim();
  return (
    <li className={styles.lesson} aria-label={`Proposed lesson ${lesson.id}`}>
      <div className={styles.lessonHead}>
        <Chip tone="sunstone">proposed</Chip>
        <Chip tone={lesson.scope === "global" ? "aether" : "ichor"} title={lesson.scope === "global" ? "Goes into every project's brief" : "Goes into this project's brief"}>
          {lesson.scope === "global" ? "all projects" : projectName(lesson.projectId)}
        </Chip>
        {lesson.itemId && <Chip title="The item this came from">{lesson.itemId}</Chip>}
      </div>
      {editing ? <TextArea minRows={2} maxRows={8} aria-label="Lesson text" value={text} onChange={(e) => setText(e.target.value)} /> : <p className={styles.lessonText}>{lesson.text}</p>}
      {lesson.evidence && <p className={styles.evidence}>Why: {lesson.evidence}</p>}
      <div className={styles.actions}>
        <Button size="sm" variant="primary" icon="check" loading={busy} disabled={text.trim() === ""} onClick={() => void decide("accepted")}>
          {edited ? "Accept edited" : "Accept"}
        </Button>
        {!editing && (
          <Button size="sm" icon="pencil" disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
        <Button size="sm" variant="ghost" icon="x" disabled={busy} onClick={() => void decide("dismissed")}>
          Dismiss
        </Button>
      </div>
    </li>
  );
}

export interface LessonsPanelProps {
  lessons: readonly FoundryLesson[];
  onChanged: () => Promise<void>;
}

/** Lessons the retro runs proposed: accept, edit or dismiss; accepted ones by scope (SPEC §10.2). */
export function LessonsPanel({ lessons, onChanged }: LessonsPanelProps) {
  const projects = useFoundry((s) => s.projects);
  const projectName = useMemo(() => (id: string) => projects[id]?.name ?? "A project that's gone", [projects]);
  const proposed = lessons.filter((l) => l.status === "proposed");
  const groups = useMemo(() => groupAccepted(lessons, projectName), [lessons, projectName]);
  return (
    <div className={styles.lessons}>
      <p className={styles.intro}>
        After an item finishes, is sent back or gets stuck, a quick review proposes a few lessons. Accepted ones go into every brief, so the agents stop repeating the mistake. Nothing is added until you accept it.
      </p>
      <section aria-label="Proposed lessons">
        <h3 className={styles.h}>Waiting for you ({proposed.length})</h3>
        {proposed.length === 0 ? (
          <Empty title="No lessons waiting" />
        ) : (
          <ul className={styles.list}>
            {proposed.map((l) => (
              <Proposed key={l.id} lesson={l} projectName={projectName} onDone={onChanged} />
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Accepted lessons">
        <h3 className={styles.h}>Accepted</h3>
        {groups.length === 0 ? (
          <p className={styles.dim}>Nothing accepted yet.</p>
        ) : (
          groups.map((g) => (
            <Panel key={g.key} className={styles.group} label={g.title}>
              <h4 className={styles.groupTitle}>
                {g.title}{" "}
                <span className={styles.dim} title="Older lessons are folded into a summary past this many">
                  {g.lessons.length} of {LESSON_CAP}
                </span>
              </h4>
              <ul className={styles.accepted}>
                {g.lessons.map((l) => (
                  <li key={l.id}>
                    <span>{l.text}</span>
                    {l.itemId && <Chip>{l.itemId}</Chip>}
                  </li>
                ))}
              </ul>
            </Panel>
          ))
        )}
      </section>
    </div>
  );
}
