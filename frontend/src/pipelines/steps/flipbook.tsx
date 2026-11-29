import { useMemo } from "react";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Stepper } from "@/components/Stepper";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { FlipbookService, type FlipStepOptions, type ProjectInfo } from "@/lib/api";
import { useLoadedList } from "./context";
import { bool, num, oneOf, str } from "./phase14";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import { PARAMS } from "./paramDefs";
import styles from "./phase14.module.css";

// Step editor for "Make a stop-motion" (flipbook), Phase 22 SPEC §8: pictures
// (or a video's frames) become a stop-motion MP4 or GIF, optionally with a
// flipbook's drawing laid over them. parse() keeps unknown fields and fills
// anything missing or out of range with the default (it never throws).

export type FlipbookStepOptions = FlipStepOptions;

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

export const FLIPBOOK_SIZES = [
  { value: "pocket", label: "Pocket 320×240" },
  { value: "classic", label: "Classic 640×480" },
  { value: "wide", label: "Wide 640×360" },
  { value: "square", label: "Square 480×480" },
  { value: "tall", label: "Tall 360×640" },
  { value: "hd", label: "HD 1280×720" },
  { value: "fhd", label: "Full HD 1920×1080" },
  { value: "source", label: "Like the first picture" },
] as const;
const SIZES = FLIPBOOK_SIZES.map((s) => s.value);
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

const speedOptions = SPEEDS.map((s) => ({ value: String(s), label: `${s} per second` }));
const scaleOptions = [{ value: "0", label: "Automatic" }, ...[1, 2, 3, 4, 5, 6, 7, 8].map((s) => ({ value: String(s), label: `×${s}` }))];
const sortOptions = [
  { value: "name", label: "Name" },
  { value: "taken", label: "Date taken" },
  { value: "input", label: "The order they arrive" },
];
const padOptions = [
  { value: "", label: "Don't pad" },
  { value: "16:9", label: "16:9 (wide)" },
  { value: "9:16", label: "9:16 (tall)" },
  { value: "1:1", label: "1:1 (square)" },
];

/** The overlay picker's choices: none, the flipbooks, and (if it was deleted) the stale choice. */
export function overlayOptions(items: readonly ProjectInfo[], loading: boolean, selected: string) {
  const gone = selected !== "" && !loading && !items.some((p) => p.id === selected);
  return [
    { value: "", label: loading ? "Loading…" : "None" },
    ...(gone ? [{ value: selected, label: "(this flipbook is gone)" }] : []),
    ...items.map((p) => ({ value: p.id, label: p.name || "Untitled" })),
  ];
}

function Editor({ value, onChange, vars }: StepEditorProps<FlipbookStepOptions>) {
  const set = (patch: Partial<FlipbookStepOptions>) => onChange({ ...value, ...patch });
  const projects = useLoadedList<ProjectInfo>(() => FlipbookService.Projects());
  const overlayOpts = useMemo(() => overlayOptions(projects.items, projects.loading, value.overlay), [projects.items, projects.loading, value.overlay]);
  const mp4 = value.format === "mp4";
  return (
    <div className={styles.stack}>
      <Field label="Make">
        <SegmentedControl
          aria-label="Make"
          value={value.format}
          options={[
            { value: "mp4", label: "MP4 video", tip: "A video; needs FFmpeg" },
            { value: "gif", label: "Looping GIF", tip: "A looping picture with no sound" },
          ]}
          onChange={(format) => set({ format })}
        />
      </Field>
      <div className={styles.pair}>
        <Field label="Size">{(c) => <Select {...c} value={value.size} options={FLIPBOOK_SIZES.map((s) => ({ value: s.value, label: s.label }))} onChange={(size) => set({ size })} />}</Field>
        <Field label="Speed">{(c) => <Select {...c} value={String(value.fps)} options={speedOptions} onChange={(v) => set({ fps: Number(v) })} />}</Field>
      </div>
      <div className={styles.pair}>
        <Field label="Fit pictures">
          <SegmentedControl
            aria-label="Fit pictures"
            value={value.fit}
            options={[
              { value: "cover", label: "Fill", tip: "Fill the frame; the edges of a picture may be cropped" },
              { value: "contain", label: "Show it all", tip: "Show the whole picture, with paper around it" },
            ]}
            onChange={(fit) => set({ fit })}
          />
        </Field>
        <Field label="Ticks per picture">{(c) => <Stepper {...c} value={value.hold} min={1} max={60} onChange={(hold) => set({ hold })} />}</Field>
      </div>
      <Field label="Drawn overlay" hint="A flipbook whose drawing is laid over the pictures.">
        {(c) => <Select {...c} value={value.overlay} options={overlayOpts} onChange={(overlay) => set({ overlay })} />}
      </Field>
      <TemplateField label="File name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
      <details className={styles.stack}>
        <summary>More</summary>
        <div className={styles.stack}>
          <Field label="Order pictures by">{(c) => <Select {...c} value={value.sort} options={sortOptions} onChange={(sort) => set({ sort })} />}</Field>
          <Field label="Scale">{(c) => <Select {...c} value={String(value.scale)} options={scaleOptions} onChange={(v) => set({ scale: Number(v) })} />}</Field>
          {mp4 ? (
            <>
              <Field label="Pad to">{(c) => <Select {...c} value={value.pad} options={padOptions} onChange={(pad) => set({ pad })} />}</Field>
              <Field label="Loops">{(c) => <Stepper {...c} value={value.loops} min={1} max={20} onChange={(loops) => set({ loops })} />}</Field>
            </>
          ) : null}
          <Switch checked={value.pingPong} label="Ping-pong" tip="Play forward, then backward" onChange={(pingPong) => set({ pingPong })} />
          <Field label="Paper colour" hint="Fills the space around a picture that doesn't fill the frame.">
            {(c) => <input {...c} type="color" value={value.paper} onChange={(e) => set({ paper: e.target.value })} />}
          </Field>
        </div>
      </details>
    </div>
  );
}

const ui = <T,>(type: string, parse: (json: string) => T, E: StepUI<T>["Editor"]): StepUI<never> =>
  ({ type, parse, Editor: E, params: PARAMS[type] }) as unknown as StepUI<never>;

export const flipbookSteps: ReadonlyArray<StepUI<never>> = [ui("flipbook", parseFlipbookStep, Editor)];

registerSteps(flipbookSteps);
