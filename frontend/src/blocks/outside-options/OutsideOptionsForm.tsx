import { Button, Field, SegmentedControl, Select, Stepper, Switch, TextField, cx, toast } from "@/components";
import { TemplateField, type TemplateVar } from "@/components/TemplateField";
import { FilesService, type OutsideOption } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { optionList, valueOf, type OptionValue, type OptionValues } from "./model";
import styles from "./OutsideOptionsForm.module.css";

/** Choices up to this many are a segmented control, more a drop-down. */
export const SEGMENTED_MAX = 4;

export interface OutsideOptionsFormProps {
  options: readonly OutsideOption[] | null | undefined;
  values: OptionValues;
  onChange: (next: OptionValues) => void;
  /** Which options: the primary ones, the rest, or all (default). */
  show?: "primary" | "rest" | "all";
  /** Tighter spacing and help as tooltips (the step editor). */
  compact?: boolean;
  /** Pipeline variables: text options become template fields that take `{vars}`. */
  vars?: readonly TemplateVar[];
  disabled?: boolean;
}

interface PathProps {
  option: OutsideOption;
  value: string;
  set: (v: string) => void;
  disabled: boolean;
}

function PathOption({ option, value, set, disabled }: PathProps) {
  const folder = option.type === "folder";
  const choose = async () => {
    try {
      const picked = folder ? await FilesService.PickFolder(option.label) : ((await FilesService.PickWith(option.label, null, false)) ?? [])[0];
      if (picked) set(picked);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    }
  };
  return (
    <Field label={option.label} hint={option.help || undefined}>
      {(c) => (
        <span className={styles.pathRow}>
          <TextField
            id={c.id}
            aria-describedby={c["aria-describedby"]}
            mono
            disabled={disabled}
            value={value}
            placeholder={folder ? "Choose a folder" : "Choose a file"}
            data-tip={folder ? "The folder this tool uses" : "The file this tool uses"}
            onChange={(e) => set(e.target.value)}
          />
          <Button size="sm" variant="secondary" icon={folder ? "folder-open" : "file"} disabled={disabled} data-tip={folder ? "Choose a folder" : "Choose a file"} onClick={() => void choose()}>
            Choose…
          </Button>
        </span>
      )}
    </Field>
  );
}

interface FieldProps {
  option: OutsideOption;
  value: OptionValue;
  set: (v: OptionValue) => void;
  compact: boolean;
  vars: readonly TemplateVar[] | undefined;
  disabled: boolean;
}

function OptionField({ option, value, set, compact, vars, disabled }: FieldProps) {
  const hint = !compact && option.help ? option.help : undefined;
  const tip = option.help || undefined;
  switch (option.type) {
    case "number":
      return (
        <Field label={option.label} hint={hint}>
          {(c) => (
            <Stepper
              id={c.id}
              aria-label={option.label}
              data-tip={tip}
              disabled={disabled}
              value={typeof value === "number" ? value : option.defaultNum}
              {...(option.min !== null ? { min: option.min } : {})}
              {...(option.max !== null ? { max: option.max } : {})}
              {...(option.step !== null ? { step: option.step } : {})}
              onChange={set}
            />
          )}
        </Field>
      );
    case "bool":
      return <Switch checked={value === true} disabled={disabled} label={option.label} tip={tip} onChange={set} />;
    case "choice": {
      const choices = (option.choices ?? []).map((x) => ({ value: x.value, label: x.label }));
      const current = typeof value === "string" ? value : option.defaultText;
      return (
        <Field label={option.label} hint={hint}>
          {(c) =>
            choices.length <= SEGMENTED_MAX ? (
              <SegmentedControl<string> aria-label={option.label} disabled={disabled} value={current} options={choices} onChange={set} />
            ) : (
              <Select<string> id={c.id} aria-label={option.label} disabled={disabled} value={current} options={choices} onChange={set} />
            )
          }
        </Field>
      );
    }
    case "file":
    case "folder":
      return <PathOption option={option} value={typeof value === "string" ? value : option.defaultText} set={set} disabled={disabled} />;
    default: {
      const text = typeof value === "string" ? value : option.defaultText;
      if (vars) return <TemplateField label={option.label} value={text} vars={vars} onChange={set} />;
      return (
        <Field label={option.label} hint={hint}>
          {(c) => <TextField id={c.id} aria-describedby={c["aria-describedby"]} data-tip={tip} disabled={disabled} value={text} onChange={(e) => set(e.target.value)} />}
        </Field>
      );
    }
  }
}

/**
 * The options form of an outside tool, built from its manifest's options
 * (Phase 24). Shared by the tool's view and the pipeline step editor.
 */
export function OutsideOptionsForm({ options, values, onChange, show = "all", compact = false, vars, disabled = false }: OutsideOptionsFormProps) {
  const shown = optionList(options).filter((o) => (show === "all" ? true : show === "primary" ? o.primary : !o.primary));
  if (shown.length === 0) return null;
  return (
    <div className={cx(styles.form, compact && styles.compact)}>
      {shown.map((o) => (
        <OptionField key={o.id} option={o} value={valueOf(o, values)} compact={compact} vars={vars} disabled={disabled} set={(v) => onChange({ ...values, [o.id]: v })} />
      ))}
    </div>
  );
}
