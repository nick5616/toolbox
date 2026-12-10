import { useMemo } from "react";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { FoundryService, FoundrySplit, FoundryWaitUntil, type FoundryDeployOptions, type FoundryProject, type FoundryQueueOptions } from "@/lib/api";
import { useLoadedList } from "./context";
import { ui } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps } from "./registry";
import styles from "./phase14.module.css";

// Foundry's steps (Phase 26, SPEC §11): "Queue features" (foundry) and
// "Deploy ready items" (foundry-deploy).

/** Mirrors modules/foundry DefaultOptions(). */
export const DEFAULT_FOUNDRY_STEP: FoundryQueueOptions = {
  project: "",
  split: FoundrySplit.SplitFile,
  quick: false,
  waitUntil: FoundryWaitUntil.WaitQueued,
  text: "",
  items: [],
};

const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);

/** Sanitises the options over the defaults; fields it doesn't know are kept. Never throws. */
export function parseFoundryStep(json: string): FoundryQueueOptions {
  const o = parseObject(json);
  return {
    ...o,
    project: str(o.project, ""),
    split: o.split === FoundrySplit.SplitList ? FoundrySplit.SplitList : FoundrySplit.SplitFile,
    quick: o.quick === true,
    waitUntil: o.waitUntil === "ready" ? FoundryWaitUntil.WaitReady : o.waitUntil === "done" ? FoundryWaitUntil.WaitDone : FoundryWaitUntil.WaitQueued,
    text: str(o.text, ""),
    items: Array.isArray(o.items) ? o.items.filter((x): x is string => typeof x === "string") : [],
  };
}

export function parseFoundryDeployStep(json: string): FoundryDeployOptions {
  const o = parseObject(json);
  return { ...o, project: str(o.project, "") };
}

/** One line on what each "wait until" means for the run. */
export const WAIT_EXPLAIN: Readonly<Record<FoundryWaitUntil, string>> = {
  [FoundryWaitUntil.WaitQueued]: "Finishes as soon as the requests are queued; Foundry carries on by itself.",
  [FoundryWaitUntil.WaitReady]: "Waits until each item is approved (spec and your check). The run shows Needs you while an item waits for a click; nothing is approved for you.",
  [FoundryWaitUntil.WaitDone]: "Waits until each item is deployed and done. Needs you shows while one waits for a click.",
  [FoundryWaitUntil.$zero]: "",
};

/** The project picker's choices: armed projects, and (if it vanished or was disarmed) the stale choice. */
export function projectOptions(projects: readonly FoundryProject[], loading: boolean, selected: string) {
  const known = projects.find((p) => p.id === selected);
  const stale = selected !== "" && !loading && (!known || !known.armed);
  return [
    { value: "", label: loading ? "Loading…" : "Choose a project" },
    ...(stale ? [{ value: selected, label: known ? `${known.name} (not armed)` : "(this project is gone)" }] : []),
    ...projects.filter((p) => p.armed).map((p) => ({ value: p.id, label: p.name })),
  ];
}

function useProjectOptions(selected: string) {
  const projects = useLoadedList<FoundryProject>(() => FoundryService.Projects());
  return useMemo(() => projectOptions(projects.items, projects.loading, selected), [projects.items, projects.loading, selected]);
}

const WAIT_CHOICES = [
  { value: FoundryWaitUntil.WaitQueued, label: "Queued" },
  { value: FoundryWaitUntil.WaitReady, label: "Ready to deploy" },
  { value: FoundryWaitUntil.WaitDone, label: "Done" },
];

function QueueEditor({ value, onChange, vars }: StepEditorProps<FoundryQueueOptions>) {
  const set = (patch: Partial<FoundryQueueOptions>) => onChange({ ...value, ...patch });
  const options = useProjectOptions(value.project);
  return (
    <div className={styles.stack}>
      <Field label="Project" hint="Only projects you've armed in Foundry are listed.">
        {(c) => <Select {...c} value={value.project} options={options} onChange={(project) => set({ project })} />}
      </Field>
      <Field label="Items from" hint="Request files only. Text typed below is one request, or split the same way.">
        <SegmentedControl
          aria-label="Items from"
          value={value.split}
          options={[
            { value: FoundrySplit.SplitFile, label: "One per file", tip: "Each file is one feature request" },
            { value: FoundrySplit.SplitList, label: "One per list item", tip: "Each top-level list item (or paragraph) is its own request" },
          ]}
          onChange={(split) => set({ split })}
        />
      </Field>
      <Switch checked={value.quick} onChange={(quick) => set({ quick })} label="Quick items" tip="Sonnet writes a short spec instead of Opus's full one" />
      <Field label="Wait until" hint={WAIT_EXPLAIN[value.waitUntil]}>
        {(c) => <Select {...c} value={value.waitUntil} options={WAIT_CHOICES} onChange={(waitUntil) => set({ waitUntil })} />}
      </Field>
      <TemplateField
        label="Request text"
        multiline
        minRows={3}
        value={value.text}
        vars={vars}
        placeholder="Used when the step gets no files, e.g. Add a dark mode to {name}"
        onChange={(text) => set({ text })}
      />
    </div>
  );
}

function DeployEditor({ value, onChange }: StepEditorProps<FoundryDeployOptions>) {
  const options = useProjectOptions(value.project);
  return (
    <div className={styles.stack}>
      <Field label="Project" hint="Deploys every item of this project that is ready, then writes the deploy log.">
        {(c) => <Select {...c} value={value.project} options={options} onChange={(project) => onChange({ ...value, project })} />}
      </Field>
    </div>
  );
}

export const foundrySteps = [ui("foundry", parseFoundryStep, QueueEditor), ui("foundry-deploy", parseFoundryDeployStep, DeployEditor)];

registerSteps(foundrySteps);
