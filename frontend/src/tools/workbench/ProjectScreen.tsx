import { useEffect, useState } from "react";
import { Button, ConfirmDialog, MenuButton, SegmentedControl, Select, Spinner } from "@/components";
import { ToolHeader } from "@/components/ToolHeader";
import { useWindowDocument } from "@/desktop/window/hooks";
import { WorkbenchService, WorkbenchStatus } from "@/lib/api";
import { isPicture } from "./logic";
import { ActionsPanel } from "./ActionsPanel";
import { FilesPanel } from "./FilesPanel";
import { LogPanel } from "./LogPanel";
import { NumbersPanel } from "./NumbersPanel";
import { PicturesPanel } from "./PicturesPanel";
import { TimePanel } from "./TimePanel";
import { STATUSES } from "./logic";
import { attempt, useProject } from "./useProject";
import styles from "./Workbench.module.css";

export type Tab = "next" | "log" | "files" | "time" | "numbers" | "wall";

const TABS = [
  { value: "next", label: "Next", tip: "The next actions checklist" },
  { value: "log", label: "Log", tip: "Dated entries, kept in a note in your Library" },
  { value: "files", label: "Files", tip: "Files that belong to this project" },
  { value: "time", label: "Time", tip: "Timer and Focus sessions" },
  { value: "numbers", label: "Numbers", tip: "Numbers over time" },
  { value: "wall", label: "Wall", tip: "Progress pictures and the timelapse" },
] as const;

export interface ProjectScreenProps {
  id: string;
  onBack: () => void;
  onChanged: () => void;
  /** Files dropped or sent to Workbench while this project is open. */
  incoming: string[];
  onIncomingTaken: () => void;
}

/** One open project. */
export function ProjectScreen({ id, onBack, onChanged, incoming, onIncomingTaken }: ProjectScreenProps) {
  const { project, loading, act } = useProject(id);
  const [tab, setTab] = useState<Tab>("next");
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useWindowDocument(project?.name ?? null);

  useEffect(() => {
    if (project) {
      setName(project.name);
      setGoal(project.doc.goal);
    }
  }, [project?.name, project?.doc.goal]); // eslint-disable-line react-hooks/exhaustive-deps

  // Files sent to the tool while a project is open go to this project: pictures on the Wall tab join the wall, anything else is attached.
  useEffect(() => {
    if (!project || incoming.length === 0) return;
    onIncomingTaken();
    const pics = incoming.filter(isPicture);
    if (tab === "wall" && pics.length > 0) void act((pid) => WorkbenchService.AddPictures(pid, pics));
    else void act((pid) => WorkbenchService.AddFiles(pid, incoming));
  }, [incoming, project]); // eslint-disable-line react-hooks/exhaustive-deps

  // The wall of cards refreshes when you go back.
  useEffect(() => () => onChanged(), [onChanged]);

  if (loading && !project) return <Spinner label="Opening the project" />;
  if (!project) {
    return (
      <div className={styles.scroll}>
        <p className={styles.hint}>That project is gone.</p>
        <Button onClick={onBack}>Back to projects</Button>
      </div>
    );
  }

  const rename = () => {
    const n = name.trim();
    if (n && n !== project.name) void act((pid) => WorkbenchService.Rename(pid, n));
    else setName(project.name);
  };

  return (
    <>
      <ToolHeader aria-label="Project">
        <Button size="sm" variant="ghost" icon="arrow-left" onClick={onBack}>
          Projects
        </Button>
        <span style={{ flex: 1 }} />
        <MenuButton
          size="sm"
          variant="ghost"
          icon="ellipsis"
          label="More"
          items={() => [{ id: "delete", label: "Delete project…", icon: "trash-2", onSelect: () => setConfirmDelete(true) }]}
        />
      </ToolHeader>
      <div className={styles.head}>
        <div className={styles.headRow}>
          <input
            className={styles.name}
            aria-label="Project name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <Select
            size="sm"
            aria-label="Status"
            value={project.doc.status}
            options={STATUSES.map((s) => ({ value: s.value, label: s.label }))}
            onChange={(status) => void act((pid) => WorkbenchService.SetStatus(pid, status as WorkbenchStatus))}
          />
        </div>
        <input
          className={styles.goal}
          aria-label="Goal"
          placeholder="What does done look like?"
          value={goal}
          maxLength={300}
          onChange={(e) => setGoal(e.target.value)}
          onBlur={() => {
            if (goal !== project.doc.goal) void act((pid) => WorkbenchService.SetGoal(pid, goal));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        {(project.missing ?? []).length > 0 && (
          <span className={styles.warn}>
            {(project.missing ?? []).length} {(project.missing ?? []).length === 1 ? "file is" : "files are"} missing from disk.
          </span>
        )}
      </div>
      <div className={styles.tabs}>
        <SegmentedControl aria-label="Project sections" size="sm" value={tab} onChange={setTab} options={TABS} />
      </div>
      {tab === "next" && <ActionsPanel project={project} act={act} />}
      {tab === "log" && <LogPanel project={project} act={act} />}
      {tab === "files" && <FilesPanel project={project} act={act} />}
      {tab === "time" && <TimePanel project={project} act={act} />}
      {tab === "numbers" && <NumbersPanel project={project} act={act} />}
      {tab === "wall" && <PicturesPanel project={project} act={act} />}
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${project.name}?`}
        body="The project's actions, sessions, numbers and wall are removed. Its note and your files stay in your Library."
        confirmLabel="Delete project"
        tone="danger"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void attempt(WorkbenchService.Delete(id)).then(() => onBack());
        }}
      />
    </>
  );
}
