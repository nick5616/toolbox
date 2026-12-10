import { Field } from "@/components/Field";
import { Switch } from "@/components/Switch";
import { TextField } from "@/components/TextField";
import { FoundrySplit, FoundryWaitUntil, type FoundryDeployOptions, type FoundryQueueOptions } from "@/lib/api";
import { ui } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps } from "./registry";
import styles from "./phase14.module.css";

// Foundry's steps (Phase 26, SPEC §11): "Queue features" (foundry) and
// "Deploy ready items" (foundry-deploy). Wave 0 stub editors; F8 completes them.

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

function QueueEditor({ value, onChange }: StepEditorProps<FoundryQueueOptions>) {
  const set = (patch: Partial<FoundryQueueOptions>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.stack}>
      <Field label="Project">{(c) => <TextField id={c.id} value={value.project} onChange={(e) => set({ project: e.target.value })} />}</Field>
      <Switch checked={value.quick} onChange={(quick) => set({ quick })} label="Quick items (Sonnet writes a short spec)" />
    </div>
  );
}

function DeployEditor({ value, onChange }: StepEditorProps<FoundryDeployOptions>) {
  return (
    <div className={styles.stack}>
      <Field label="Project">{(c) => <TextField id={c.id} value={value.project} onChange={(e) => onChange({ ...value, project: e.target.value })} />}</Field>
    </div>
  );
}

export const foundrySteps = [ui("foundry", parseFoundryStep, QueueEditor), ui("foundry-deploy", parseFoundryDeployStep, DeployEditor)];

registerSteps(foundrySteps);
