import { useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Switch } from "@/components/Switch";
import { UnwatermarkMethod, UnwatermarkService, type UnwatermarkStepOptions, type Watermark } from "@/lib/api";
import { LEARN_HERE, METHOD_OPTIONS, STRENGTH_RANGE, sanitizeUnwatermarkStep } from "@/tools/unwatermark/options";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";
import styles from "./docs.module.css";

// Step editor for the Watermark Remover ("unwatermark"): a saved logo, or learn
// the logo from the pictures the step receives.

export const DEFAULT_UNWATERMARK_STEP: UnwatermarkStepOptions = { watermark: LEARN_HERE, method: UnwatermarkMethod.MethodAuto, strength: 1, cleanEdges: true, needsLook: 0.6 };

/** Parses the step's options JSON; invalid or missing fields fall back to the defaults. */
export function parseUnwatermarkStep(json: string): UnwatermarkStepOptions {
  return sanitizeUnwatermarkStep(parseObject(json), DEFAULT_UNWATERMARK_STEP);
}

function Editor({ value, onChange }: StepEditorProps<UnwatermarkStepOptions>) {
  const set = (patch: Partial<UnwatermarkStepOptions>) => onChange({ ...value, ...patch });
  const [logos, setLogos] = useState<Watermark[]>([]);
  useEffect(() => {
    let cancelled = false;
    UnwatermarkService.Watermarks()
      .then((l) => !cancelled && setLogos(l ?? []))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const known = value.watermark === LEARN_HERE || logos.some((l) => l.id === value.watermark);
  const options = [
    { value: LEARN_HERE, label: "Learn from these pictures" },
    ...logos.map((l) => ({ value: l.id, label: l.name })),
    ...(known ? [] : [{ value: value.watermark, label: "A saved logo that is no longer there" }]),
  ];
  return (
    <div className={styles.stack}>
      <Field label="Logo" hint="Learning needs a batch of pictures with the same logo. Saved logos are made in the Watermark Remover.">
        {(c) => <Select id={c.id} aria-describedby={c["aria-describedby"]} value={value.watermark} options={options} onChange={(watermark) => set({ watermark })} />}
      </Field>
      <Field label="Method">
        <SegmentedControl aria-label="Method" value={value.method} options={METHOD_OPTIONS} onChange={(method) => set({ method })} />
      </Field>
      <Field label="Strength">
        {(c) => (
          <Slider id={c.id} aria-label="Strength" min={STRENGTH_RANGE.min} max={STRENGTH_RANGE.max} step={STRENGTH_RANGE.step} value={value.strength} format={(v) => v.toFixed(2)} onChange={(strength) => set({ strength })} />
        )}
      </Field>
      <Switch checked={value.cleanEdges} onChange={(cleanEdges) => set({ cleanEdges })} label="Clean edges" />
      <Field label="Needs a look below" hint="Pictures with a clean score under this are listed for a check.">
        {(c) => <Slider id={c.id} aria-label="Needs a look below" min={0} max={1} step={0.05} value={value.needsLook} format={(v) => `${Math.round(v * 100)}%`} onChange={(needsLook) => set({ needsLook })} />}
      </Field>
    </div>
  );
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const unwatermarkSteps: ReadonlyArray<StepUI<never>> = [ui("unwatermark", parseUnwatermarkStep, Editor)];

registerSteps(unwatermarkSteps);
