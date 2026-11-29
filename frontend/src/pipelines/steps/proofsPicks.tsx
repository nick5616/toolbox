import { PicksStepMode, type PicksStepOptions } from "@/lib/api";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";

// Step editor for Picks ("picks"). Wave 0 stub (Phase 23): U2 owns this
// file and replaces the editor; the defaults and parse stay compatible.

export const DEFAULT_PICKS_STEP: PicksStepOptions = { mode: PicksStepMode.StepAsk, target: 20, name: "{pipeline} {date}", sheet: true, copies: false };

export function parsePicksStep(json: string): PicksStepOptions {
  return { ...DEFAULT_PICKS_STEP, ...(parseObject(json) as Partial<PicksStepOptions>) };
}

function Editor(_props: StepEditorProps<PicksStepOptions>) {
  return <p>Picks options are coming.</p>;
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const picksSteps: ReadonlyArray<StepUI<never>> = [ui("picks", parsePicksStep, Editor)];

registerSteps(picksSteps);
