import { Button } from "@/components/Button";
import { Field } from "@/components/Field";
import { SegmentedControl } from "@/components/SegmentedControl";
import { Select } from "@/components/Select";
import { Switch } from "@/components/Switch";
import { TemplateField } from "@/components/TemplateField";
import { CrateAction, CrateDest, FilesService, type CrateOptions } from "@/lib/api";
import { ACTION_CHOICES, DEFAULT_CRATE_OPTIONS, DEST_CHOICES, PACK_FORMAT_CHOICES, sanitizeCrateOptions } from "@/tools/crate/options";
import { ui } from "./phase14";
import { parseObject, registerSteps, type StepEditorProps } from "./registry";
import styles from "./phase14.module.css";

// Step editor of Crate ("crate"): unpack, test or make archives. The password
// is never a step option (a protected archive fails its cell with the
// password message; "Do it myself" fixes it); `entries` is the tool's own.

/** Mirrors modules/crate DefaultOptions() (the step options are the tool's options). */
export const DEFAULT_CRATE_STEP: CrateOptions = { ...DEFAULT_CRATE_OPTIONS };

export function parseCrateStep(json: string): CrateOptions {
  const r = parseObject(json);
  return { ...r, ...sanitizeCrateOptions(r, DEFAULT_CRATE_STEP) };
}

function CrateEditor({ value, onChange, vars }: StepEditorProps<CrateOptions>) {
  const set = (patch: Partial<CrateOptions>) => onChange({ ...value, ...patch });
  const choose = async () => {
    try {
      const dir = await FilesService.PickFolder("Unpack into");
      if (dir) set({ folder: dir });
    } catch {
      // Dismissed or failed: keep the folder.
    }
  };
  return (
    <div className={styles.stack}>
      <Field label="Do this">{(c) => <Select id={c.id} aria-label="Do this" value={value.action} options={ACTION_CHOICES.map((o) => ({ ...o }))} onChange={(action) => set({ action })} />}</Field>
      {value.action === CrateAction.ActionExtract && (
        <>
          <Field label="Unpack">{(c) => <Select id={c.id} aria-label="Unpack" value={value.dest} options={DEST_CHOICES.map((o) => ({ ...o }))} onChange={(dest) => set({ dest })} />}</Field>
          {value.dest === CrateDest.DestFolder && (
            <div className={styles.row}>
              <TemplateField label="Folder" value={value.folder} vars={vars} placeholder="An existing folder" onChange={(folder) => set({ folder })} />
              <Button size="sm" variant="secondary" onClick={() => void choose()}>
                Choose…
              </Button>
            </div>
          )}
          <Switch checked={value.ownFolder} onChange={(ownFolder) => set({ ownFolder })} label="Each archive in its own folder" />
          <p className={styles.hint}>Later steps get the unpacked files and the variable {"{folder}"}. Nothing is ever overwritten, and links and programs are never run.</p>
        </>
      )}
      {value.action === CrateAction.ActionTest && <p className={styles.hint}>Reads every file to check it isn&apos;t damaged. Nothing is written; the archives pass through to the next step.</p>}
      {value.action === CrateAction.ActionPack && (
        <>
          <Field label="Format">
            <SegmentedControl aria-label="Format" value={value.packFormat} options={PACK_FORMAT_CHOICES.map((o) => ({ value: o.value, label: o.label }))} onChange={(packFormat) => set({ packFormat })} />
          </Field>
          <TemplateField label="Archive name" value={value.packName} vars={vars} placeholder="Named after the first file" onChange={(packName) => set({ packName })} />
        </>
      )}
    </div>
  );
}

/** Only the options of the chosen action matter. */
function relevant(options: Record<string, unknown>, pointer: string): boolean {
  const action = options.action;
  switch (pointer) {
    case "/dest":
    case "/ownFolder":
      return action === CrateAction.ActionExtract;
    case "/folder":
      return action === CrateAction.ActionExtract && options.dest === CrateDest.DestFolder;
    case "/packFormat":
    case "/packName":
      return action === CrateAction.ActionPack;
    default:
      return true;
  }
}

export const crateSteps = [{ ...ui("crate", parseCrateStep, CrateEditor), relevant }] as ReturnType<typeof ui>[];

registerSteps(crateSteps);
