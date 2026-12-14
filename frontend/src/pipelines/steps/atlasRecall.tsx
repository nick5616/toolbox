import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Stepper } from "@/components/Stepper";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { toast } from "@/components/toast";
import { FilesService, RecallScopeKind, RecallService, type AtlasOptions, type RecallOptions, type RecallProjectChip } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import type { ParamOverrides } from "../params";
import { useLoadedList } from "./context";
import { bool, num, oneOf, str } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Step editors of the second brain's Atlas ("Find related") and Recall
// ("Ask your notes"), Phase 28 Part B. parse() keeps unknown fields and
// fills anything missing or out of range with the default; it never throws.

// ---------- Atlas: Find related ("atlas") ----------

/** Mirrors modules/atlas DefaultOptions(). */
export const DEFAULT_ATLAS_STEP: AtlasOptions = { limit: 10, similar: true };

export function parseAtlasStep(json: string): AtlasOptions {
  const r = parseObject(json);
  const limit = Math.round(num(r.limit, DEFAULT_ATLAS_STEP.limit));
  return { ...r, limit: limit >= 1 && limit <= 50 ? limit : DEFAULT_ATLAS_STEP.limit, similar: bool(r.similar, DEFAULT_ATLAS_STEP.similar) };
}

function AtlasEditor({ value, onChange }: StepEditorProps<AtlasOptions>) {
  return (
    <div className={styles.stack}>
      <Field label="Keep the most related">
        {(c) => <Stepper id={c.id} aria-label="Keep the most related" value={value.limit} min={1} max={50} step={1} onChange={(limit) => onChange({ ...value, limit })} />}
      </Field>
      <Switch checked={value.similar} onChange={(similar) => onChange({ ...value, similar })} label="Also find files that look or read alike" />
      <p className={styles.hint}>Finds files and notes connected to each file or note by links, lineage and projects. Look-alikes need Smart search.</p>
    </div>
  );
}

const ATLAS_PARAMS: ParamOverrides = {
  "/limit": { label: "Most related to keep", min: 1, max: 50, primary: true },
  "/similar": { label: "Include look-alikes", tip: "Also uses Smart search for files that look or read alike" },
};

// ---------- Recall: Ask your notes ("recall") ----------

const SCOPES = [RecallScopeKind.ScopeAll, RecallScopeKind.ScopeNotes, RecallScopeKind.ScopeProject, RecallScopeKind.ScopeFolder, RecallScopeKind.ScopeWeek] as const;

/** Mirrors modules/recall DefaultOptions(). */
export const DEFAULT_RECALL_STEP: RecallOptions = { question: "What did I work on this week?", scope: { kind: RecallScopeKind.ScopeWeek, ref: "" }, limit: 8 };

export function parseRecallStep(json: string): RecallOptions {
  const r = parseObject(json);
  const d = DEFAULT_RECALL_STEP;
  const scope = (r.scope && typeof r.scope === "object" ? r.scope : {}) as Record<string, unknown>;
  const limit = Math.round(num(r.limit, d.limit));
  return {
    ...r,
    question: str(r.question, d.question),
    scope: { kind: oneOf(scope.kind, SCOPES, d.scope.kind), ref: str(scope.ref, "") },
    limit: limit >= 1 && limit <= 12 ? limit : d.limit,
  };
}

const loadProjects = (): Promise<RecallProjectChip[] | null> => RecallService.Projects();

function RecallEditor({ value, onChange, vars }: StepEditorProps<RecallOptions>) {
  const projects = useLoadedList(loadProjects);
  const set = (patch: Partial<RecallOptions>) => onChange({ ...value, ...patch });
  const kind = value.scope.kind;
  const pickFolder = async () => {
    try {
      const dir = await FilesService.PickFolder("Read this folder");
      if (dir) set({ scope: { kind, ref: dir } });
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  return (
    <div className={styles.stack}>
      <TemplateField label="Question" multiline minRows={2} value={value.question} vars={vars} onChange={(question) => set({ question })} />
      <Field label="Read">
        <SegmentedControl<RecallScopeKind>
          aria-label="Read"
          value={kind}
          options={[
            { value: RecallScopeKind.ScopeAll, label: "Everything" },
            { value: RecallScopeKind.ScopeNotes, label: "Notes" },
            { value: RecallScopeKind.ScopeProject, label: "A project" },
            { value: RecallScopeKind.ScopeFolder, label: "A folder" },
            { value: RecallScopeKind.ScopeWeek, label: "This week" },
          ]}
          onChange={(k) => set({ scope: { kind: k, ref: k === kind ? value.scope.ref : k === RecallScopeKind.ScopeProject ? (projects.items[0]?.id ?? "") : "" } })}
        />
      </Field>
      {kind === RecallScopeKind.ScopeProject && (
        <Field label="Project">
          {(c) =>
            projects.items.length > 0 ? (
              <Select {...c} value={value.scope.ref} options={projects.items.map((p) => ({ value: p.id, label: p.name }))} onChange={(ref) => set({ scope: { kind, ref } })} />
            ) : (
              <p className={styles.hint}>No Workbench projects yet.</p>
            )
          }
        </Field>
      )}
      {kind === RecallScopeKind.ScopeFolder && (
        <Field label="Folder">
          <Button size="sm" variant="secondary" data-tip={value.scope.ref ? displayPath(value.scope.ref) : "Choose the folder to read"} onClick={() => void pickFolder()}>
            {value.scope.ref ? (value.scope.ref.split(/[\\/]/).filter(Boolean).pop() ?? value.scope.ref) : "Choose…"}
          </Button>
        </Field>
      )}
      <Field label="Passages to read">
        {(c) => <Stepper id={c.id} aria-label="Passages to read" value={value.limit} min={1} max={12} step={1} onChange={(limit) => set({ limit })} />}
      </Field>
      <p className={styles.hint}>The answer is written to Recall in your library, and the steps after this one get {"{answer}"} and {"{sources}"}. Uses the local chat model; nothing leaves this computer.</p>
    </div>
  );
}

const RECALL_PARAMS: ParamOverrides = {
  "/question": { label: "Question", type: "text", primary: true, tip: "What to ask. Can use {variables}" },
  "/scope/kind": {
    label: "Read",
    type: "choice",
    choices: [
      { value: RecallScopeKind.ScopeAll, label: "Everything" },
      { value: RecallScopeKind.ScopeNotes, label: "Notes" },
      { value: RecallScopeKind.ScopeProject, label: "A project" },
      { value: RecallScopeKind.ScopeFolder, label: "A folder" },
      { value: RecallScopeKind.ScopeWeek, label: "This week" },
    ],
    primary: true,
  },
  "/scope/ref": { label: "Project or folder", tip: "A project's ID or a folder's path, for A project / A folder" },
  "/limit": { label: "Passages to read", min: 1, max: 12 },
};

export const atlasRecallSteps: ReadonlyArray<StepUI<never>> = [
  { type: "atlas", parse: parseAtlasStep, Editor: AtlasEditor, params: ATLAS_PARAMS } as unknown as StepUI<never>,
  { type: "recall", parse: parseRecallStep, Editor: RecallEditor, params: RECALL_PARAMS } as unknown as StepUI<never>,
];

registerSteps(atlasRecallSteps);
