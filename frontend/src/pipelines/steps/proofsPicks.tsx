import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Stepper } from "@/components/Stepper";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { PicksStepMode, type PicksStepOptions } from "@/lib/api";
import { bool, num, oneOf, str } from "./phase14";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";
import styles from "./phase14.module.css";

// Step editor for Picks ("picks"), Phase 23. parse() keeps unknown fields and
// fills anything missing or out of range with the default. The pipelines UI
// gives editors no waiting state, so "waits for you" is explained in a hint.

/** Mirrors modules/picks DefaultStepOptions(). */
export const DEFAULT_PICKS_STEP: PicksStepOptions = { mode: PicksStepMode.StepAsk, target: 20, name: "{pipeline} {date}", sheet: true, copies: false };

const MODES = [PicksStepMode.StepAsk, PicksStepMode.StepSuggest] as const;

export function parsePicksStep(json: string): PicksStepOptions {
  const r = parseObject(json);
  const d = DEFAULT_PICKS_STEP;
  const target = Math.round(num(r.target, d.target));
  const name = str(r.name, d.name);
  return {
    ...r,
    mode: oneOf(r.mode, MODES, d.mode),
    target: target >= 1 && target <= 500 ? target : d.target,
    name: name.trim() === "" ? d.name : name,
    sheet: bool(r.sheet, d.sheet),
    copies: bool(r.copies, d.copies),
  } as PicksStepOptions;
}

function Editor({ value, onChange, vars }: StepEditorProps<PicksStepOptions>) {
  const set = (patch: Partial<PicksStepOptions>) => onChange({ ...value, ...patch });
  const ask = value.mode === PicksStepMode.StepAsk;
  return (
    <div className={styles.stack}>
      <Field label="Choose">
        <SegmentedControl
          aria-label="Choose"
          value={value.mode}
          options={[
            { value: PicksStepMode.StepAsk, label: "I'll pick" },
            { value: PicksStepMode.StepSuggest, label: "Suggest" },
          ]}
          onChange={(mode) => set({ mode })}
        />
      </Field>
      <p className={styles.hint}>{ask ? "The run waits: Picks opens with the pictures and continues when you press Done." : "Picks takes its own suggestion, no waiting."}</p>
      <Field label="How many edits does the package include?">
        {(c) => <Stepper {...c} value={value.target} min={1} max={500} aria-label="How many" onChange={(target) => set({ target })} />}
      </Field>
      <TemplateField label="Session name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
      <Switch label="Picks sheet (PDF)" checked={value.sheet} onChange={(sheet) => set({ sheet })} tip="Write a PDF with the picks in a grid, captioned with file names" />
      <Switch label="Copy the picked pictures" checked={value.copies} onChange={(copies) => set({ copies })} tip="Copy the picked proofs into the Picks folder, named by camera file name" />
    </div>
  );
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const picksSteps: ReadonlyArray<StepUI<never>> = [ui("picks", parsePicksStep, Editor)];

registerSteps(picksSteps);
