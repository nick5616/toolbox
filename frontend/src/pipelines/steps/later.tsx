import { Field } from "@/components/Field";
import { Stepper } from "@/components/Stepper";
import { TemplateField } from "@/components/TemplateField";
import type { LaterStepOptions } from "@/lib/api";
import { num, str } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import type { ParamOverrides } from "../params";
import styles from "./phase14.module.css";

// Later's pipeline step (Phase 28 Part B §B2.5): "Add to Later" queues each
// file it receives, or a link, to read, watch or try.

export const MAX_SNOOZE_HOURS = 24 * 365;

/** Mirrors modules/later DefaultStepOptions(). */
export const DEFAULT_LATER_STEP: LaterStepOptions = { url: "", title: "", note: "", snoozeHours: 0 };

export function parseLaterStep(json: string): LaterStepOptions {
  const r = parseObject(json);
  return {
    ...r,
    url: str(r.url, ""),
    title: str(r.title, ""),
    note: str(r.note, ""),
    snoozeHours: Math.round(Math.min(MAX_SNOOZE_HOURS, Math.max(0, num(r.snoozeHours, 0)))),
  };
}

export const LATER_PARAMS: ParamOverrides = {
  "/url": { label: "Link to queue", primary: true },
  "/title": { label: "Title" },
  "/note": { label: "Note" },
  "/snoozeHours": { label: "Hide for (hours)", min: 0, max: MAX_SNOOZE_HOURS },
};

function LaterEditor({ value, onChange, vars }: StepEditorProps<LaterStepOptions>) {
  return (
    <div className={styles.stack}>
      <TemplateField
        label="Link to queue"
        value={value.url}
        vars={vars}
        placeholder="Leave empty to queue each file"
        onChange={(url) => onChange({ ...value, url })}
      />
      <TemplateField label="Title" value={value.title} vars={vars} placeholder="Leave empty to use the name" onChange={(title) => onChange({ ...value, title })} />
      <TemplateField label="Note" multiline minRows={2} value={value.note} vars={vars} onChange={(note) => onChange({ ...value, note })} />
      <Field label="Hide for">
        {(c) => <Stepper {...c} value={value.snoozeHours} min={0} max={MAX_SNOOZE_HOURS} unit="hours" onChange={(snoozeHours) => onChange({ ...value, snoozeHours })} />}
      </Field>
      <p className={styles.hint}>{value.url.trim() ? "Queues this link in Later." : "Queues each file the step receives in Later. The files go on unchanged."}</p>
    </div>
  );
}

registerSteps([{ type: "later", parse: parseLaterStep, Editor: LaterEditor, params: LATER_PARAMS } as unknown as StepUI<never>]);
