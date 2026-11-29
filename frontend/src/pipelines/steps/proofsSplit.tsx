import { SheetCaptionPlace, SheetNameMode, SheetOutFormat, SheetSplitMode, type SheetSplitStepOptions } from "@/lib/api";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";

// Step editor for the Contact Sheet Splitter ("sheet-split"). Wave 0 stub (Phase 23): U1 owns this
// file and replaces the editor; the defaults and parse stay compatible.

export const DEFAULT_SHEET_SPLIT_STEP: SheetSplitStepOptions = {
  mode: SheetSplitMode.ModeAuto,
  name: SheetNameMode.NameCaptions,
  pattern: "{sheet} p{page} {n}",
  format: SheetOutFormat.FormatKeep,
  sensitivity: 0.5,
  trim: 0,
  dpi: 300,
  includeLayers: false,
  minSide: 64,
  captions: true,
  grid: { rows: 4, cols: 4, top: 2, right: 3, bottom: 2, left: 3, gapX: 3, gapY: 2, caption: SheetCaptionPlace.CaptionBelow, captionSize: 8, exact: false },
};

export function parseSheetSplitStep(json: string): SheetSplitStepOptions {
  return { ...DEFAULT_SHEET_SPLIT_STEP, ...(parseObject(json) as Partial<SheetSplitStepOptions>) };
}

function Editor(_props: StepEditorProps<SheetSplitStepOptions>) {
  return <p>the Contact Sheet Splitter options are coming.</p>;
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const sheetSplitSteps: ReadonlyArray<StepUI<never>> = [ui("sheet-split", parseSheetSplitStep, Editor)];

registerSteps(sheetSplitSteps);
