import { useEffect, useState } from "react";
import { effect as cabinetEffect } from "@/blocks/cabinet/registry";
import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { Select } from "@/components/Select";
import { Slider } from "@/components/Slider";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { TextField } from "@/components/TextField";
import { FilesService, JamService, type Cabinet, type Horizon, type Jam, type Overprint } from "@/lib/api";
import { bool, num, str } from "./phase14";
import { ANGLES, EFFECT_CHOICES, FINISHES, FORMS, JAM_ACTIONS, JAM_MOVES, KIT_KINDS, PAGE_MODES, PRINT_KINDS, SHAPES, type Choice } from "./musicChoices";
import { Pad, toPoints } from "./musicPad";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Step editors of the music steps: Grow a path (Horizon), Pull a print
// (Overprint), Replay a performance (Jam), Run through an effect (Cabinet) and
// the three the ready-made workflows leave things behind with. The defaults
// mirror each module's DefaultOptions().

function Pick({ label, value, choices, onChange }: { label: string; value: string; choices: Choice[]; onChange: (v: string) => void }) {
  const line = choices.find((c) => c.value === value)?.line;
  return (
    <Field label={label} hint={line}>
      {(c) => <Select {...c} value={value} options={choices} onChange={onChange} />}
    </Field>
  );
}

function Num({ label, value, min, max, step = 1, format, onChange }: { label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      {(c) => <Slider {...c} aria-label={label} value={value} min={min} max={max} step={step} format={format} onChange={onChange} />}
    </Field>
  );
}

function Seed({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className={styles.row}>
      <span className={styles.hint}>Seed {value}: the same seed makes the same thing.</span>
      <Button variant="secondary" size="sm" icon="dices" onClick={() => onChange(1 + Math.floor(Math.random() * 999999))}>
        Another
      </Button>
    </div>
  );
}

// ---- Grow a path ----

function parseHorizon(json: string): Horizon.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "grow"), project: str(r.project, ""), tempoBpm: num(r.tempoBpm, 0), bars: num(r.bars, 64), shape: str(r.shape, "rise"), ghost: str(r.ghost, ""), stroke: str(r.stroke, ""), form: str(r.form, ""), twin: bool(r.twin, false), pick: num(r.pick, 0), finish: str(r.finish, "clean"), seed: num(r.seed, 1), stems: bool(r.stems, true), scroll: bool(r.scroll, true), name: str(r.name, "{name}") } as Horizon.Options;
}

const strokeOf = (s: string) => s.split(/\s+/).filter(Boolean).map(Number).filter((v) => Number.isFinite(v));

function HorizonEditor({ value, onChange, vars }: StepEditorProps<Horizon.Options>) {
  const set = (p: Partial<Horizon.Options>) => onChange({ ...value, ...p });
  const chooseSong = async () => {
    const paths = (await FilesService.PickWith("A song whose shape to follow", [".wav", ".mp3", ".flac", ".m4a"], false)) ?? [];
    if (paths[0]) set({ ghost: paths[0] });
  };
  return (
    <div className={styles.stack}>
      <Pick label="Arrangement" value={value.form} choices={FORMS} onChange={(form) => set({ form })} />
      {value.form === "" && (
        <>
          <Pick label="Shape" value={value.shape} choices={SHAPES} onChange={(shape) => set({ shape })} />
          {value.shape === "drawn" && <Pad label="The horizon to grow along" points={toPoints(strokeOf(value.stroke))} onChange={(p) => set({ stroke: p.join(" ") })} />}
          {value.shape === "ghost" && (
            <div className={styles.row}>
              <Button variant="secondary" icon="file" onClick={() => void chooseSong()}>
                Choose the song
              </Button>
              <span className={styles.hint}>{value.ghost ? value.ghost.split(/[\\/]/).pop() : "No song chosen"}</span>
            </div>
          )}
          <Num label="Length in bars" value={value.bars} min={16} max={160} step={8} onChange={(bars) => set({ bars })} />
        </>
      )}
      <Pick label="Finish" value={value.finish} choices={FINISHES} onChange={(finish) => set({ finish })} />
      <Num label="Sounds to keep" value={value.pick} min={0} max={8} format={(v) => (v === 0 ? "All" : `The ${v} that fit best`)} onChange={(pick) => set({ pick })} />
      <Num label="Tempo" value={value.tempoBpm} min={0} max={180} format={(v) => (v === 0 ? "From the sounds" : `${v} BPM`)} onChange={(tempoBpm) => set({ tempoBpm })} />
      <Switch checked={value.stems} label="Save stems" onChange={(stems) => set({ stems })} />
      <Switch checked={value.scroll} label="Paint the scroll picture" onChange={(scroll) => set({ scroll })} />
      <Switch checked={value.twin} label="Also make its upside-down twin" onChange={(twin) => set({ twin })} />
      <Seed value={value.seed} onChange={(seed) => set({ seed })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

// ---- Pull a print ----

function parseOverprint(json: string): Overprint.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "print"), project: str(r.project, ""), angle: str(r.angle, ""), finish: str(r.finish, "clean"), mutation: num(r.mutation, 35), keep: num(r.keep, 0.15), seed: num(r.seed, 1), stems: bool(r.stems, true), askGrid: bool(r.askGrid, true), picture: bool(r.picture, true), name: str(r.name, "{name}") } as Overprint.Options;
}

function OverprintEditor({ value, onChange, vars }: StepEditorProps<Overprint.Options>) {
  const set = (p: Partial<Overprint.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Pick label="Twist" value={value.angle} choices={ANGLES} onChange={(angle) => set({ angle })} />
      <Pick label="Finish" value={value.finish} choices={FINISHES} onChange={(finish) => set({ finish })} />
      <Num label="Mutation" value={value.mutation} min={0} max={100} onChange={(mutation) => set({ mutation })} />
      <Num label="How much of the original to keep" value={value.keep} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(keep) => set({ keep })} />
      <Switch checked={value.askGrid} label="Ask me about unsure beats" onChange={(askGrid) => set({ askGrid })} />
      <Switch checked={value.stems} label="Save stems" onChange={(stems) => set({ stems })} />
      <Switch checked={value.picture} label="Save the print as a picture" onChange={(picture) => set({ picture })} />
      <Seed value={value.seed} onChange={(seed) => set({ seed })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

// ---- Replay a performance ----

function parseJam(json: string): Jam.Options {
  const r = parseObject(json);
  return { ...r, action: str(r.action, "replay"), project: str(r.project, ""), session: str(r.session, ""), version: str(r.version, ""), moves: str(r.moves, ""), stems: bool(r.stems, true), name: str(r.name, "{name}") } as Jam.Options;
}

interface Saved {
  id: string;
  name: string;
  versions: { id: string; name: string }[];
}

/** The Jams on disk and the performances of the chosen one. */
function useSaved(project: string): { jams: Choice[]; performances: Saved[] } {
  const [jams, setJams] = useState<Choice[]>([]);
  const [performances, setPerformances] = useState<Saved[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const list = (await JamService.List()) ?? [];
        if (live) setJams(list.map((p) => ({ value: p.id, label: p.name })));
      } catch {
        if (live) setJams([]);
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    setPerformances([]);
    if (!project) return;
    void (async () => {
      try {
        const doc = await JamService.Get(project);
        if (live) setPerformances((doc.sessions ?? []).map((s) => ({ id: s.id, name: s.name, versions: (s.versions ?? []).map((v) => ({ id: v.id, name: v.name })) })));
      } catch {
        if (live) setPerformances([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [project]);
  return { jams, performances };
}

function SavedPerformance({ value, set }: { value: Jam.Options; set: (p: Partial<Jam.Options>) => void }) {
  const { jams, performances } = useSaved(value.project);
  if (jams.length === 0) return <p className={styles.hint}>No Jams yet. Play something in Jam, keep the performance, and it appears here.</p>;
  const chosen = performances.find((s) => s.id === value.session);
  return (
    <>
      <Pick label="Jam" value={value.project} choices={[{ value: "", label: "Choose a Jam" }, ...jams]} onChange={(project) => set({ project, session: "", version: "" })} />
      {value.project !== "" && <Pick label="Performance" value={value.session} choices={[{ value: "", label: performances.length ? "Choose a performance" : "Nothing saved in this Jam" }, ...performances.map((s) => ({ value: s.id, label: s.name }))]} onChange={(session) => set({ session, version: "" })} />}
      {chosen && chosen.versions.length > 0 && <Pick label="Version" value={value.version} choices={[{ value: "", label: "As it was played" }, ...chosen.versions.map((v) => ({ value: v.id, label: v.name }))]} onChange={(version) => set({ version })} />}
    </>
  );
}

function JamEditor({ value, onChange, vars }: StepEditorProps<Jam.Options>) {
  const set = (p: Partial<Jam.Options>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Pick label="What to do" value={value.action} choices={JAM_ACTIONS} onChange={(action) => set({ action })} />
      {value.action !== "stage" && (
        <>
          <Pick label="Moves to replay" value={value.moves} choices={JAM_MOVES} onChange={(moves) => set({ moves })} />
          {value.moves === "" && <SavedPerformance value={value} set={set} />}
          <Switch checked={value.stems} label="Save stems" onChange={(stems) => set({ stems })} />
        </>
      )}
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

// ---- Run through an effect ----

function parseCabinet(json: string): Cabinet.Options {
  const r = parseObject(json);
  const params = r.params && typeof r.params === "object" ? (r.params as Record<string, number>) : {};
  return { ...r, effect: str(r.effect, "geode"), preset: str(r.preset, ""), params, curvesJson: str(r.curvesJson, ""), seed: num(r.seed, 1), tail: num(r.tail, 4), name: str(r.name, "{name} ({effect})") } as Cabinet.Options;
}

type Curves = Record<string, { at: number; v: number }[]>;

function curvesOf(json: string): Curves {
  const out: Curves = {};
  for (const [knob, list] of Object.entries(parseObject(json || "{}"))) {
    if (Array.isArray(list)) out[knob] = list.filter((p): p is { at: number; v: number } => typeof p?.at === "number" && typeof p?.v === "number");
  }
  return out;
}

function CurveEditor({ value, onChange }: { value: Cabinet.Options; onChange: (curvesJson: string) => void }) {
  const knobs = (cabinetEffect(value.effect)?.dsp.params ?? []).filter((p) => p.scale !== "choice" && p.scale !== "toggle");
  const curves = curvesOf(value.curvesJson);
  const [knob, setKnob] = useState("");
  const current = knobs.find((k) => k.id === knob) ?? knobs.find((k) => curves[k.id]) ?? knobs[0];
  if (!current) return null;
  const save = (next: Curves) => onChange(Object.keys(next).length ? JSON.stringify(next) : "");
  const drawn = curves[current.id];
  return (
    <>
      <Pick label="Draw a knob over the file" value={current.id} choices={knobs.map((k) => ({ value: k.id, label: curves[k.id] ? `${k.label} (drawn)` : k.label, line: k.tip }))} onChange={setKnob} />
      <Pad label={`${current.label} over the file`} points={toPoints((drawn ?? []).map((p) => p.v))} onChange={(p) => save({ ...curves, [current.id]: p.map((v, i) => ({ at: Math.round((i / (p.length - 1)) * 1000) / 1000, v })) })} />
      {drawn && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            const next = { ...curves };
            delete next[current.id];
            save(next);
          }}
        >
          Hold {current.label} still
        </Button>
      )}
    </>
  );
}

function CabinetEditor({ value, onChange, vars }: StepEditorProps<Cabinet.Options>) {
  const set = (p: Partial<Cabinet.Options>) => onChange({ ...value, ...p });
  const presets = (cabinetEffect(value.effect)?.presets ?? []).map((p) => ({ value: p.id, label: p.name }));
  return (
    <div className={styles.stack}>
      <Pick label="Effect" value={value.effect} choices={EFFECT_CHOICES} onChange={(effect) => set({ effect, preset: "", params: {}, curvesJson: "" })} />
      <Pick label="Preset" value={value.preset} choices={[{ value: "", label: "As it comes" }, ...presets]} onChange={(preset) => set({ preset, params: {} })} />
      <CurveEditor key={value.effect} value={value} onChange={(curvesJson) => set({ curvesJson })} />
      <Num label="Ring on after the end" value={value.tail} min={0} max={20} format={(v) => `${v} s`} onChange={(tail) => set({ tail })} />
      <Seed value={value.seed} onChange={(seed) => set({ seed })} />
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

// ---- Cut a loop kit ----

interface KitOptions {
  kind: string;
  bars: number;
  perPart: number;
  tempoBpm: number;
  seed: number;
  name: string;
}

function parseKit(json: string): KitOptions {
  const r = parseObject(json);
  return { kind: str(r.kind, "cells"), bars: num(r.bars, 4), perPart: num(r.perPart, 4), tempoBpm: num(r.tempoBpm, 0), seed: num(r.seed, 1), name: str(r.name, "{name}") };
}

function KitEditor({ value, onChange, vars }: StepEditorProps<KitOptions>) {
  const set = (p: Partial<KitOptions>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Pick label="What to cut" value={value.kind} choices={KIT_KINDS} onChange={(kind) => set({ kind })} />
      <Num label="Bars in a loop" value={value.bars} min={1} max={8} onChange={(bars) => set({ bars })} />
      {value.kind === "cells" && <Num label="Loops from each part" value={value.perPart} min={1} max={8} onChange={(perPart) => set({ perPart })} />}
      <Num label="Tempo" value={value.tempoBpm} min={0} max={180} format={(v) => (v === 0 ? "From the sounds" : `${v} BPM`)} onChange={(tempoBpm) => set({ tempoBpm })} />
      {value.kind === "onesound" && <Seed value={value.seed} onChange={(seed) => set({ seed })} />}
      <TemplateField label="Name" value={value.name} vars={vars} onChange={(name) => set({ name })} />
    </div>
  );
}

// ---- Make a living page ----

interface PageOptions {
  mode: string;
  title: string;
  to: string;
  note: string;
  days: number;
  seed: number;
  maxMb: number;
}

function parsePage(json: string): PageOptions {
  const r = parseObject(json);
  return { mode: str(r.mode, "living"), title: str(r.title, "{name}"), to: str(r.to, ""), note: str(r.note, ""), days: num(r.days, 7), seed: num(r.seed, 1), maxMb: num(r.maxMb, 6) };
}

function PageEditor({ value, onChange, vars }: StepEditorProps<PageOptions>) {
  const set = (p: Partial<PageOptions>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Pick label="How it plays" value={value.mode} choices={PAGE_MODES} onChange={(mode) => set({ mode })} />
      <TemplateField label="Title" value={value.title} vars={vars} onChange={(title) => set({ title })} />
      {value.mode === "slow" && (
        <>
          <TemplateField label="Who it is for" value={value.to} vars={vars} onChange={(to) => set({ to })} />
          <TemplateField label="Message" value={value.note} vars={vars} multiline onChange={(note) => set({ note })} />
          <Num label="Days to open" value={value.days} min={2} max={30} onChange={(days) => set({ days })} />
        </>
      )}
      <Num label="Size to aim for" value={value.maxMb} min={2} max={20} format={(v) => `${v} MB`} onChange={(maxMb) => set({ maxMb })} />
      {value.mode === "living" && <Seed value={value.seed} onChange={(seed) => set({ seed })} />}
      <p className={styles.hint}>One .html file that works with no internet.</p>
    </div>
  );
}

// ---- Print and fold ----

interface PrintOptions {
  kind: string;
  title: string;
  to: string;
  note: string;
  bars: number;
}

function parsePrint(json: string): PrintOptions {
  const r = parseObject(json);
  return { kind: str(r.kind, "map"), title: str(r.title, "{name}"), to: str(r.to, ""), note: str(r.note, ""), bars: num(r.bars, 16) };
}

function PrintEditor({ value, onChange, vars }: StepEditorProps<PrintOptions>) {
  const set = (p: Partial<PrintOptions>) => onChange({ ...value, ...p });
  return (
    <div className={styles.stack}>
      <Pick label="What to print" value={value.kind} choices={PRINT_KINDS} onChange={(kind) => set({ kind })} />
      <TemplateField label="Title" value={value.title} vars={vars} onChange={(title) => set({ title })} />
      {value.kind === "postcard" && <Field label="To">{(c) => <TextField {...c} value={value.to} onChange={(e) => set({ to: e.target.value })} />}</Field>}
      {(value.kind === "postcard" || value.kind === "sleeve" || value.kind === "guide") && <TemplateField label="A few words to print" value={value.note} vars={vars} multiline onChange={(note) => set({ note })} />}
      {value.kind === "musicbox" && <Num label="Bars of tune" value={value.bars} min={4} max={64} step={4} onChange={(bars) => set({ bars })} />}
    </div>
  );
}

// ---- parameters ----

const hidden = (label: string) => ({ label, hidden: true });
const choice = (label: string, choices: Choice[]) => ({ label, type: "choice", choices: choices.map((c) => ({ value: c.value, label: c.label })), primary: true });
const plain = (label: string) => ({ label });
const main = (label: string) => ({ label, primary: true });

export const musicSteps: ReadonlyArray<StepUI<never>> = [
  {
    type: "horizon", parse: parseHorizon, Editor: HorizonEditor,
    params: { "/action": hidden("Action"), "/project": hidden("Piece"), "/form": choice("Arrangement", FORMS), "/shape": choice("Shape", SHAPES), "/bars": main("Length in bars"), "/finish": choice("Finish", FINISHES), "/tempoBpm": plain("Tempo (0 = from the sounds)"), "/ghost": plain("Follow a song"), "/stroke": plain("Drawn heights"), "/twin": plain("Upside-down twin"), "/pick": plain("Sounds to keep (0 = all)"), "/seed": plain("Seed"), "/stems": plain("Save stems"), "/scroll": plain("Scroll picture"), "/name": plain("Name") },
  },
  {
    type: "overprint", parse: parseOverprint, Editor: OverprintEditor,
    params: { "/action": hidden("Action"), "/project": hidden("Sheet"), "/angle": choice("Twist", ANGLES), "/finish": choice("Finish", FINISHES), "/mutation": main("Mutation"), "/keep": main("Keep"), "/seed": plain("Seed"), "/stems": plain("Save stems"), "/askGrid": plain("Ask about unsure beats"), "/picture": plain("Print picture"), "/name": plain("Name") },
  },
  {
    type: "jam", parse: parseJam, Editor: JamEditor,
    params: { "/action": choice("What to do", JAM_ACTIONS), "/moves": choice("Moves", JAM_MOVES), "/project": hidden("Jam"), "/session": hidden("Performance"), "/version": hidden("Version"), "/stems": main("Save stems"), "/name": plain("Name") },
  },
  {
    type: "cabinet", parse: parseCabinet, Editor: CabinetEditor,
    params: { "/effect": choice("Effect", EFFECT_CHOICES), "/preset": plain("Preset"), "/params": hidden("Knobs"), "/curvesJson": hidden("Curves"), "/seed": plain("Seed"), "/tail": plain("Tail (seconds)"), "/name": plain("Name") },
  },
  {
    type: "loop-kit", parse: parseKit, Editor: KitEditor,
    params: { "/kind": choice("What to cut", KIT_KINDS), "/bars": main("Bars in a loop"), "/perPart": plain("Loops from each part"), "/tempoBpm": plain("Tempo (0 = from the sounds)"), "/seed": plain("Seed"), "/name": plain("Name") },
  },
  {
    type: "living-page", parse: parsePage, Editor: PageEditor,
    params: { "/mode": choice("How it plays", PAGE_MODES), "/title": main("Title"), "/to": plain("Who it is for"), "/note": plain("Message"), "/days": plain("Days to open"), "/seed": plain("Seed"), "/maxMb": plain("Size to aim for (MB)") },
  },
  {
    type: "print-fold", parse: parsePrint, Editor: PrintEditor,
    params: { "/kind": choice("What to print", PRINT_KINDS), "/title": main("Title"), "/to": plain("To"), "/note": plain("Words to print"), "/bars": plain("Bars of tune") },
  },
] as unknown as ReadonlyArray<StepUI<never>>;

registerSteps(musicSteps);
