import { useMemo } from "react";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { TemplateField } from "@/components/TemplateField";
import { WorkbenchAttach, WorkbenchService, type WorkbenchCard, type WorkbenchStepOptions } from "@/lib/api";
import { useLoadedList } from "./context";
import { oneOf, str } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import type { ParamOverrides } from "../params";
import styles from "./phase14.module.css";

// Workbench's pipeline step (Phase 28 Part B §B2.3): "Log to project" adds a
// line, and the step's files, to a project's log.

/** Mirrors modules/workbench DefaultStepOptions(). */
export const DEFAULT_WORKBENCH_STEP: WorkbenchStepOptions = { project: "", note: "", attach: WorkbenchAttach.AttachFiles };

const ATTACH = [WorkbenchAttach.AttachNone, WorkbenchAttach.AttachFiles, WorkbenchAttach.AttachWall] as const;

export function parseWorkbenchStep(json: string): WorkbenchStepOptions {
  const r = parseObject(json);
  return {
    ...r,
    project: str(r.project, ""),
    note: str(r.note, ""),
    attach: oneOf(r.attach, ATTACH, WorkbenchAttach.AttachFiles),
  };
}

export const WORKBENCH_PARAMS: ParamOverrides = {
  "/project": { label: "Project", hidden: true },
  "/note": { label: "Log note", primary: true },
  "/attach": {
    label: "Files go to",
    type: "choice",
    choices: [
      { value: WorkbenchAttach.AttachNone, label: "Only the log entry" },
      { value: WorkbenchAttach.AttachFiles, label: "The project's files" },
      { value: WorkbenchAttach.AttachWall, label: "The progress wall" },
    ],
  },
};

function projectOptions(items: readonly WorkbenchCard[], loading: boolean, selected: string) {
  const missing = selected !== "" && !loading && !items.some((p) => p.id === selected);
  return [
    { value: "", label: loading ? "Loading…" : "Pick a project" },
    ...(missing ? [{ value: selected, label: "(this project is gone)" }] : []),
    ...items.map((p) => ({ value: p.id, label: p.name })),
  ];
}

function WorkbenchEditor({ value, onChange, vars }: StepEditorProps<WorkbenchStepOptions>) {
  const projects = useLoadedList<WorkbenchCard>(() => WorkbenchService.Projects());
  const opts = useMemo(() => projectOptions(projects.items, projects.loading, value.project), [projects.items, projects.loading, value.project]);
  return (
    <div className={styles.stack}>
      <Field label="Project">{(c) => <Select {...c} value={value.project} options={opts} onChange={(project) => onChange({ ...value, project })} />}</Field>
      <TemplateField
        label="Log note"
        multiline
        minRows={2}
        value={value.note}
        vars={vars}
        placeholder="e.g. Finished {name}"
        onChange={(note) => onChange({ ...value, note })}
      />
      <Field label="Files go to">
        <SegmentedControl
          aria-label="Files go to"
          value={value.attach}
          options={[
            { value: WorkbenchAttach.AttachNone, label: "Log only", tip: "List the files in the log entry and nothing more" },
            { value: WorkbenchAttach.AttachFiles, label: "Files", tip: "Also attach them to the project's Files" },
            { value: WorkbenchAttach.AttachWall, label: "Wall", tip: "Also put the pictures on the progress wall" },
          ]}
          onChange={(attach) => onChange({ ...value, attach })}
        />
      </Field>
      {!projects.loading && projects.items.length === 0 && <p className={styles.hint}>No projects yet. Start one in Workbench first.</p>}
    </div>
  );
}

registerSteps([{ type: "workbench", parse: parseWorkbenchStep, Editor: WorkbenchEditor, params: WORKBENCH_PARAMS } as unknown as StepUI<never>]);
