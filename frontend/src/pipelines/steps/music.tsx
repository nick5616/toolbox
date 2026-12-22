import { Field } from "@/components/Field";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import type { Cabinet, Horizon, Jam, Overprint } from "@/lib/api";
import { bool, num, str } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Step editors of the music tools (Phase 29): Grow a path (Horizon), Pull a
// print (Overprint), Replay a performance (Jam) and Run through an effect
// (Cabinet). The defaults mirror each module's DefaultOptions().
// CONTRACT STUB: the pipeline package completes them.

const FINISHES = [
  { value: "clean", label: "Clean" },
  { value: "club", label: "Club" },
  { value: "hyperpop", label: "Hyperpop" },
];

function parseHorizon(json: string): Horizon.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "grow"), project: str(r.project, ""), tempoBpm: num(r.tempoBpm, 0), bars: num(r.bars, 64), shape: str(r.shape, "rise"), ghost: str(r.ghost, ""), finish: str(r.finish, "clean"), seed: num(r.seed, 1), stems: bool(r.stems, true), scroll: bool(r.scroll, true), name: str(r.name, "{name}") } as Horizon.Options;
}

function HorizonEditor({ value, onChange, vars }: StepEditorProps<Horizon.Options>) {
  const set = (p: Partial<Horizon.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Field label="Shape">{(c) => <Select {...c} value={value.shape} options={["rise", "wave", "flat", "valley", "cliff"].map((v) => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))} onChange={(shape) => set({ shape })} />}</Field>
      <Field label="Finish">{(c) => <Select {...c} value={value.finish} options={FINISHES} onChange={(finish) => set({ finish })} />}</Field>
      <Switch checked={value.stems} label="Stems" onChange={(stems) => set({ stems })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

function parseOverprint(json: string): Overprint.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "print"), project: str(r.project, ""), angle: str(r.angle, "between-the-words"), finish: str(r.finish, "clean"), mutation: num(r.mutation, 35), keep: num(r.keep, 0.15), seed: num(r.seed, 1), stems: bool(r.stems, true), name: str(r.name, "{name}") } as Overprint.Options;
}

function OverprintEditor({ value, onChange, vars }: StepEditorProps<Overprint.Options>) {
  const set = (p: Partial<Overprint.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Field label="Finish">{(c) => <Select {...c} value={value.finish} options={FINISHES} onChange={(finish) => set({ finish })} />}</Field>
      <Field label="Mutation">{(c) => <Slider {...c} value={value.mutation} min={0} max={100} step={1} onChange={(mutation) => set({ mutation })} />}</Field>
      <Switch checked={value.stems} label="Stems" onChange={(stems) => set({ stems })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

function parseJam(json: string): Jam.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "replay"), project: str(r.project, ""), session: str(r.session, ""), version: str(r.version, ""), stems: bool(r.stems, true), name: str(r.name, "{name}") } as Jam.Options;
}

function JamEditor({ value, onChange, vars }: StepEditorProps<Jam.Options>) {
  const set = (p: Partial<Jam.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Switch checked={value.stems} label="Stems" onChange={(stems) => set({ stems })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

const EFFECT_CHOICES = [
  { value: "geode", label: "Geode" },
  { value: "black-hole", label: "Black Hole" },
  { value: "weather", label: "Weather" },
  { value: "misprint", label: "Misprint" },
  { value: "laser-box", label: "Laser Box" },
  { value: "thing", label: "The Thing in the Well" },
  { value: "no-far-side", label: "No Far Side" },
];

function parseCabinet(json: string): Cabinet.Options {
  const r = parseObject(json);
  const params = r.params && typeof r.params === "object" ? (r.params as Record<string, number>) : {};
  return { ...r, effect: str(r.effect, "geode"), preset: str(r.preset, ""), params, curvesJson: str(r.curvesJson, ""), seed: num(r.seed, 1), tail: num(r.tail, 4), name: str(r.name, "{name} ({effect})") } as Cabinet.Options;
}

function CabinetEditor({ value, onChange, vars }: StepEditorProps<Cabinet.Options>) {
  const set = (p: Partial<Cabinet.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Field label="Effect">{(c) => <Select {...c} value={value.effect} options={EFFECT_CHOICES} onChange={(effect) => set({ effect, preset: "", params: {} })} />}</Field>
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

const hidden = (label: string) => ({ label, hidden: true });
const choice = (label: string, choices: { value: string; label: string }[]) => ({ label, type: "choice", choices, primary: true });

export const musicSteps: ReadonlyArray<StepUI<never>> = [
  {
    type: "horizon", parse: parseHorizon, Editor: HorizonEditor,
    params: { "/action": hidden("Action"), "/project": hidden("Piece"), "/tempoBpm": { label: "Tempo (0 = from the sounds)" }, "/bars": { label: "Length in bars", primary: true }, "/shape": { label: "Shape", primary: true }, "/ghost": { label: "Follow a song" }, "/finish": choice("Finish", FINISHES), "/seed": { label: "Seed" }, "/stems": { label: "Stems" }, "/scroll": { label: "Picture" }, "/name": { label: "Name" } },
  },
  {
    type: "overprint", parse: parseOverprint, Editor: OverprintEditor,
    params: { "/action": hidden("Action"), "/project": hidden("Sheet"), "/angle": { label: "Angle", primary: true }, "/finish": choice("Finish", FINISHES), "/mutation": { label: "Mutation" }, "/keep": { label: "Keep" }, "/seed": { label: "Seed" }, "/stems": { label: "Stems" }, "/name": { label: "Name" } },
  },
  {
    type: "jam", parse: parseJam, Editor: JamEditor,
    params: { "/action": hidden("Action"), "/project": hidden("Jam"), "/session": hidden("Performance"), "/version": hidden("Version"), "/stems": { label: "Stems", primary: true }, "/name": { label: "Name" } },
  },
  {
    type: "cabinet", parse: parseCabinet, Editor: CabinetEditor,
    params: { "/effect": choice("Effect", EFFECT_CHOICES), "/preset": { label: "Preset" }, "/params": hidden("Knobs"), "/curvesJson": hidden("Curves"), "/seed": { label: "Seed" }, "/tail": { label: "Tail (seconds)" }, "/name": { label: "Name" } },
  },
] as unknown as ReadonlyArray<StepUI<never>>;

registerSteps(musicSteps);
