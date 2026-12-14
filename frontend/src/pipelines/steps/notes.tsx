import { Field } from "@/components/Field";
import { Select } from "@/components/Select";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import type { NotesAppendOptions, NotesMakeOptions } from "@/lib/api";
import { isTemplateId, TEMPLATE_CHOICES } from "@/tools/notes/templates";
import type { ParamOverrides } from "../params";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Notebook's two steps (Phase 28 Part B §B2.2): "Append to note" (type
// "notes") and "Make a note from template" (type "notes-make").

const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);

/** Mirrors modules/notes DefaultAppendOptions(). */
export const DEFAULT_APPEND_STEP: NotesAppendOptions = { note: "today", text: "", linkFiles: true };

export function parseAppendStep(json: string): NotesAppendOptions {
  const r = parseObject(json);
  return { ...r, note: str(r.note, DEFAULT_APPEND_STEP.note), text: str(r.text, ""), linkFiles: bool(r.linkFiles, DEFAULT_APPEND_STEP.linkFiles) };
}

/** Mirrors modules/notes DefaultMakeOptions(). */
export const DEFAULT_MAKE_STEP: NotesMakeOptions = { template: "blank", title: "{name}", folder: "", body: "", linkFiles: true };

export function parseMakeStep(json: string): NotesMakeOptions {
  const r = parseObject(json);
  return {
    ...r,
    template: isTemplateId(r.template) ? r.template : DEFAULT_MAKE_STEP.template,
    title: str(r.title, DEFAULT_MAKE_STEP.title),
    folder: str(r.folder, ""),
    body: str(r.body, ""),
    linkFiles: bool(r.linkFiles, DEFAULT_MAKE_STEP.linkFiles),
  };
}

function AppendEditor({ value, onChange, vars }: StepEditorProps<NotesAppendOptions>) {
  const set = (patch: Partial<NotesAppendOptions>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.stack}>
      <TemplateField label="Note" value={value.note} vars={vars} placeholder="today" onChange={(note) => set({ note })} />
      <p className={styles.hint}>
        {value.note.trim() === "" || value.note.trim().toLowerCase() === "today"
          ? "Adds to today's daily note (made if it isn't there yet)."
          : "Adds to this note in your Notes folder (made if it isn't there yet), for example Projects/{project}."}
      </p>
      <TemplateField label="Text to add" multiline minRows={3} value={value.text} vars={vars} placeholder="Optional, e.g. Rendered {name}" onChange={(text) => set({ text })} />
      <Switch label="Add a link or embed for each file" checked={value.linkFiles} onChange={(linkFiles) => set({ linkFiles })} />
    </div>
  );
}

function MakeEditor({ value, onChange, vars }: StepEditorProps<NotesMakeOptions>) {
  const set = (patch: Partial<NotesMakeOptions>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.stack}>
      <Field label="Template">
        {(c) => <Select id={c.id} value={isTemplateId(value.template) ? value.template : "blank"} options={TEMPLATE_CHOICES} onChange={(template) => set({ template })} />}
      </Field>
      <TemplateField label="Title" value={value.title} vars={vars} placeholder="{name}" onChange={(title) => set({ title })} />
      <TemplateField label="Folder" value={value.folder} vars={vars} placeholder="Projects/{project}" onChange={(folder) => set({ folder })} />
      <TemplateField label="Text to add under the template" multiline minRows={3} value={value.body} vars={vars} onChange={(body) => set({ body })} />
      <Switch label="Add a link or embed for each file" checked={value.linkFiles} onChange={(linkFiles) => set({ linkFiles })} />
    </div>
  );
}

const choices = (): ParamOverrides["x"] => ({ choices: TEMPLATE_CHOICES.map((t) => ({ value: t.value, label: t.label })) });

const APPEND_PARAMS: ParamOverrides = {
  "/note": { label: "Note", tip: "today, or a note path such as Projects/Synth build", primary: true },
  "/text": { label: "Text to add", primary: true },
  "/linkFiles": { label: "Link the files" },
};

const MAKE_PARAMS: ParamOverrides = {
  "/template": { label: "Template", type: "choice", ...choices(), primary: true },
  "/title": { label: "Title", primary: true },
  "/folder": { label: "Folder", tip: "Inside your Notes folder" },
  "/body": { label: "Text to add" },
  "/linkFiles": { label: "Link the files" },
};

export const notesSteps: ReadonlyArray<StepUI<never>> = [
  { type: "notes", parse: parseAppendStep, Editor: AppendEditor, params: APPEND_PARAMS } as unknown as StepUI<never>,
  { type: "notes-make", parse: parseMakeStep, Editor: MakeEditor, params: MAKE_PARAMS } as unknown as StepUI<never>,
];

registerSteps(notesSteps);
