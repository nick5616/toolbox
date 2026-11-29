import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Stepper } from "@/components/Stepper";
import { Switch } from "@/components/Switch";
import { TemplateField, type TemplateVar } from "@/components/TemplateField";
import { SheetCaptionPlace, SheetNameMode, SheetSplitMode, type SheetSplitStepOptions } from "@/lib/api";
import {
  CAPTION_PLACES,
  DEFAULT_SPLIT_OPTIONS,
  FORMAT_OPTIONS,
  GRID_LIMITS,
  MODE_OPTIONS,
  NAME_OPTIONS,
  PATTERN_TOKENS,
  patternProblem,
  sanitizeSplitOptions,
  toStepOptions,
} from "@/tools/sheet-split/options";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";
import styles from "./docs.module.css";

// Step editor for the Contact Sheet Splitter ("sheet-split"). Each sheet makes
// one folder of pictures; the step passes the pictures on.

export const DEFAULT_SHEET_SPLIT_STEP: SheetSplitStepOptions = toStepOptions(DEFAULT_SPLIT_OPTIONS);

/** Parses the step's options JSON; unknown or invalid fields fall back to the defaults. */
export function parseSheetSplitStep(json: string): SheetSplitStepOptions {
  return toStepOptions(sanitizeSplitOptions(parseObject(json), DEFAULT_SPLIT_OPTIONS));
}

const TOKEN_LABELS: Record<string, string> = {
  sheet: "The sheet's name",
  page: "Page number",
  row: "Row on the page",
  col: "Column on the page",
  n: "Picture number",
  caption: "The caption under the picture",
};

function Editor({ value, onChange, vars }: StepEditorProps<SheetSplitStepOptions>) {
  const set = (patch: Partial<SheetSplitStepOptions>) => onChange({ ...value, ...patch });
  const setGrid = (patch: Partial<SheetSplitStepOptions["grid"]>) => onChange({ ...value, grid: { ...value.grid, ...patch } });
  const g = value.grid;
  const grid = value.mode === SheetSplitMode.ModeGrid;
  const templateVars: TemplateVar[] = [
    ...PATTERN_TOKENS.map((t) => ({ name: t.slice(1, -1), label: TOKEN_LABELS[t.slice(1, -1)] ?? t })),
    ...vars.filter((v) => !(v.name in TOKEN_LABELS)).map((v) => ({ name: v.name, label: v.label })),
  ];
  const problem = patternProblem(value.pattern, true);
  return (
    <div className={styles.stack}>
      <Field label="Find pictures">
        <SegmentedControl aria-label="Find pictures" value={value.mode} options={MODE_OPTIONS} onChange={(mode) => set({ mode })} />
      </Field>
      <Field label="Names">
        <SegmentedControl aria-label="Names" value={value.name} options={NAME_OPTIONS} onChange={(name) => set({ name })} />
      </Field>
      <TemplateField
        label={value.name === SheetNameMode.NameCaptions ? "Name when there is no caption" : "Name pattern"}
        value={value.pattern}
        vars={templateVars}
        placeholder="{sheet} p{page} {n}"
        error={problem || undefined}
        onChange={(pattern) => set({ pattern })}
      />
      <Field label="Format">
        <Select value={value.format} options={FORMAT_OPTIONS.map((f) => ({ value: f.value, label: f.label }))} onChange={(format) => set({ format })} />
      </Field>
      {grid && (
        <>
          <div className={styles.row}>
            <Field label="Rows">
              {() => <Stepper aria-label="Rows" value={g.rows} min={GRID_LIMITS.rows[0]} max={GRID_LIMITS.rows[1]} step={1} onChange={(rows) => setGrid({ rows })} />}
            </Field>
            <Field label="Columns">
              {() => <Stepper aria-label="Columns" value={g.cols} min={GRID_LIMITS.cols[0]} max={GRID_LIMITS.cols[1]} step={1} onChange={(cols) => setGrid({ cols })} />}
            </Field>
          </div>
          <div className={styles.row}>
            <Field label="Top margin %">
              {() => <Stepper aria-label="Top margin" value={g.top} min={0} max={GRID_LIMITS.margin[1]} step={0.5} onChange={(top) => setGrid({ top })} />}
            </Field>
            <Field label="Bottom margin %">
              {() => <Stepper aria-label="Bottom margin" value={g.bottom} min={0} max={GRID_LIMITS.margin[1]} step={0.5} onChange={(bottom) => setGrid({ bottom })} />}
            </Field>
            <Field label="Left margin %">
              {() => <Stepper aria-label="Left margin" value={g.left} min={0} max={GRID_LIMITS.margin[1]} step={0.5} onChange={(left) => setGrid({ left })} />}
            </Field>
            <Field label="Right margin %">
              {() => <Stepper aria-label="Right margin" value={g.right} min={0} max={GRID_LIMITS.margin[1]} step={0.5} onChange={(right) => setGrid({ right })} />}
            </Field>
          </div>
          <div className={styles.row}>
            <Field label="Gap across %">
              {() => <Stepper aria-label="Gap across" value={g.gapX} min={0} max={GRID_LIMITS.gap[1]} step={0.5} onChange={(gapX) => setGrid({ gapX })} />}
            </Field>
            <Field label="Gap down %">
              {() => <Stepper aria-label="Gap down" value={g.gapY} min={0} max={GRID_LIMITS.gap[1]} step={0.5} onChange={(gapY) => setGrid({ gapY })} />}
            </Field>
          </div>
          <Field label="Caption">
            <SegmentedControl aria-label="Caption place" size="sm" value={g.caption} options={CAPTION_PLACES.map((c) => ({ value: c.value, label: c.label }))} onChange={(caption) => setGrid({ caption })} />
          </Field>
          {g.caption !== SheetCaptionPlace.CaptionNone && (
            <Field label="Caption band %">
              {() => <Stepper aria-label="Caption band" value={g.captionSize} min={0} max={GRID_LIMITS.captionSize[1]} step={1} onChange={(captionSize) => setGrid({ captionSize })} />}
            </Field>
          )}
          <Switch checked={g.exact} onChange={(exact) => setGrid({ exact })} label="Exact grid (no edge fitting)" />
        </>
      )}
      {!grid && value.mode !== SheetSplitMode.ModePDFPictures && (
        <Field label="Sensitivity">
          {(c) => <Slider id={c.id} aria-label="Sensitivity" min={0} max={1} step={0.05} value={value.sensitivity} format={(v) => `${Math.round(v * 100)}%`} onChange={(sensitivity) => set({ sensitivity })} />}
        </Field>
      )}
    </div>
  );
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const sheetSplitSteps: ReadonlyArray<StepUI<never>> = [ui("sheet-split", parseSheetSplitStep, Editor)];

registerSteps(sheetSplitSteps);
