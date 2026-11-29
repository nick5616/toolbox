import { UnwatermarkMethod, type UnwatermarkStepOptions } from "@/lib/api";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";

// Step editor for the Watermark Remover ("unwatermark"). Wave 0 stub (Phase 23): U1 owns this
// file and replaces the editor; the defaults and parse stay compatible.

export const DEFAULT_UNWATERMARK_STEP: UnwatermarkStepOptions = { watermark: "learn", method: UnwatermarkMethod.MethodAuto, strength: 1, cleanEdges: true, needsLook: 0.6 };

export function parseUnwatermarkStep(json: string): UnwatermarkStepOptions {
  return { ...DEFAULT_UNWATERMARK_STEP, ...(parseObject(json) as Partial<UnwatermarkStepOptions>) };
}

function Editor(_props: StepEditorProps<UnwatermarkStepOptions>) {
  return <p>the Watermark Remover options are coming.</p>;
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const unwatermarkSteps: ReadonlyArray<StepUI<never>> = [ui("unwatermark", parseUnwatermarkStep, Editor)];

registerSteps(unwatermarkSteps);
