import { TemplateField } from "@/components/TemplateField";
import type { InboxOptions } from "@/lib/api";
import { str } from "./phase14";
import { registerSteps, parseObject, type StepEditorProps, type StepUI } from "./registry";
import type { ParamOverrides } from "../params";
import styles from "./phase14.module.css";

// Step editor for "Add to Inbox" (inbox), Phase 28 Part B §B2.1: the files the
// step receives are copied into the library's Inbox folder, and the text (a
// thought or a link) becomes an item too. parse() never throws.

/** Mirrors modules/inbox DefaultOptions(). */
export const DEFAULT_INBOX_STEP: InboxOptions = { text: "", project: "" };

export function parseInboxStep(json: string): InboxOptions {
  const o = parseObject(json);
  return { text: str(o.text, DEFAULT_INBOX_STEP.text), project: str(o.project, DEFAULT_INBOX_STEP.project) };
}

function InboxEditor({ value, onChange, vars }: StepEditorProps<InboxOptions>) {
  const set = (patch: Partial<InboxOptions>) => onChange({ ...value, ...patch });
  return (
    <div className={styles.stack}>
      <TemplateField
        label="Text to add"
        multiline
        minRows={2}
        value={value.text}
        vars={vars}
        placeholder="Leave empty to add only the files"
        onChange={(text) => set({ text })}
      />
      <TemplateField label="For project" value={value.project} vars={vars} placeholder="Optional, e.g. Amp build" onChange={(project) => set({ project })} />
      <p className={styles.hint}>Files are copied into your library's Inbox folder; the originals aren't touched. A text that is only a link is saved as a link.</p>
    </div>
  );
}

export const INBOX_PARAMS: ParamOverrides = {
  "/text": { label: "Text to add", tip: "A thought or a link to put in the Inbox. Takes {variables}", primary: true },
  "/project": { label: "For project", tip: "Optional: the project this is for" },
};

export const inboxSteps: ReadonlyArray<StepUI<never>> = [
  { type: "inbox", parse: parseInboxStep, Editor: InboxEditor, params: INBOX_PARAMS } as unknown as StepUI<never>,
];

registerSteps(inboxSteps);
