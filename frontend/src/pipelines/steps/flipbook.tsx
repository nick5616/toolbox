import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Stepper } from "@/components/Stepper";
import { TemplateField } from "@/components/TemplateField";
import { bool, num, oneOf, str } from "./phase14";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";
import styles from "./phase14.module.css";

// Step editor for "Make a stop-motion" (flipbook), Phase 22. Wave 0 stub: the
// options type is hand-written until the bindings are regenerated (then swap
// it for `FlipbookStepOptions` from @/lib/api); F5 builds the full editor
// (size, fit, speed, overlay picker). parse() keeps unknown fields and fills
// anything missing or out of range with the default.

export interface FlipbookStepOptions {
  size: string;
  fit: string;
  fps: number;
  hold: number;
  format: string;
  scale: number;
  pad: string;
  loops: number;
  pingPong: boolean;
  sort: string;
  overlay: string;
  paper: string;
  name: string;
}

/** Mirrors modules/flipbook DefaultStepOptions() (a Go test pins the JSON). */
export const DEFAULT_FLIPBOOK_STEP: FlipbookStepOptions = {
  size: "hd",
  fit: "cover",
  fps: 12,
  hold: 1,
  format: "mp4",
  scale: 0,
  pad: "",
  loops: 1,
  pingPong: false,
  sort: "name",
  overlay: "",
  paper: "#f6f1e3",
  name: "Stop-motion {date}",
};

const SIZES = ["pocket", "classic", "wide", "square", "tall", "hd", "fhd", "source"] as const;
const FITS = ["cover", "contain"] as const;
const FORMATS = ["mp4", "gif"] as const;
const PADS = ["", "16:9", "9:16", "1:1"] as const;
const SORTS = ["name", "taken", "input"] as const;
const SPEEDS = [1, 2, 3, 4, 6, 8, 12, 15, 24, 30] as const;

const clampInt = (v: unknown, d: number, lo: number, hi: number): number => {
  const n = Math.round(num(v, d));
  return n >= lo && n <= hi ? n : d;
};

export function parseFlipbookStep(json: string): FlipbookStepOptions {
  const r = parseObject(json);
  const d = DEFAULT_FLIPBOOK_STEP;
  const fps = Math.round(num(r.fps, d.fps));
  const paper = str(r.paper, d.paper);
  const name = str(r.name, d.name);
  return {
    ...r,
    size: oneOf(r.size, SIZES, d.size as (typeof SIZES)[number]),
    fit: oneOf(r.fit, FITS, d.fit as (typeof FITS)[number]),
    fps: (SPEEDS as readonly number[]).includes(fps) ? fps : d.fps,
    hold: clampInt(r.hold, d.hold, 1, 60),
    format: oneOf(r.format, FORMATS, d.format as (typeof FORMATS)[number]),
    scale: clampInt(r.scale, d.scale, 0, 8),
    pad: oneOf(r.pad, PADS, d.pad as (typeof PADS)[number]),
    loops: clampInt(r.loops, d.loops, 1, 20),
    pingPong: bool(r.pingPong, d.pingPong),
    sort: oneOf(r.sort, SORTS, d.sort as (typeof SORTS)[number]),
    overlay: str(r.overlay, d.overlay),
    paper: /^#[0-9a-fA-F]{6}$/.test(paper) ? paper : d.paper,
    name: name.trim() === "" ? d.name : name,
  } as FlipbookStepOptions;
}

function Editor({ value, onChange, vars }: StepEditorProps<FlipbookStepOptions>) {
  const set = (patch: Partial<FlipbookStepOptions>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.stack}>
      <Field label="Make">
        <SegmentedControl
          aria-label="Make"
          value={value.format}
          options={[
            { value: "mp4", label: "MP4 video" },
            { value: "gif", label: "Looping GIF" },
          ]}
          onChange={(format) => set({ format })}
        />
      </Field>
      <Field label="Ticks per picture">
        {(c) => <Stepper {...c} value={value.hold} min={1} max={60} aria-label="Ticks per picture" onChange={(hold) => set({ hold })} />}
      </Field>
      <TemplateField label="File name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
      <p className={styles.hint}>More options (size, speed, overlay) are in the step's parameters.</p>
    </div>
  );
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const flipbookSteps: ReadonlyArray<StepUI<never>> = [ui("flipbook", parseFlipbookStep, Editor)];

registerSteps(flipbookSteps);
