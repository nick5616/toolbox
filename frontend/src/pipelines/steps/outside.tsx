import { OutsideOptionsForm, optionList, sanitizeValues, type OptionValues } from "@/blocks/outside-options";
import type { OutsideOption } from "@/lib/api";
import { useModules } from "@/state/modules";
import type { ParamOverride, ParamOverrides } from "../params";
import { parseObject, type StepEditorProps, type StepUI } from "./registry";
import styles from "./phase14.module.css";

// Phase 24: the step editor of every outside tool ("ext-<id>"), built from the
// options of its manifest (descriptor.outside.options). It is not registered
// per tool: `registerStepFallback` in steps/index.ts calls `outsideStepUI`.

/** Parameters shown on a node without expanding it (the step panel allows at most 4). */
const MAX_PRIMARY = 4;

/** The parameter metadata of one option: label, type, choices and bounds from the manifest. */
function paramOf(o: OutsideOption, primary: boolean): ParamOverride {
  const base: ParamOverride = { label: o.label, primary };
  if (o.help) base.tip = o.help;
  switch (o.type) {
    case "number":
      return { ...base, type: "number", ...(o.min !== null ? { min: o.min } : {}), ...(o.max !== null ? { max: o.max } : {}) };
    case "bool":
      return { ...base, type: "toggle" };
    case "choice":
      return { ...base, type: "choice", choices: (o.choices ?? []).map((c) => ({ value: c.value, label: c.label })) };
    default:
      return { ...base, type: "text" };
  }
}

/** Parameter overrides for a tool's options, keyed by JSON pointer ("/workers"). */
export function outsideParams(options: readonly OutsideOption[]): ParamOverrides {
  let primaries = 0;
  const out: Record<string, ParamOverride> = {};
  for (const o of options) {
    const primary = o.primary && primaries < MAX_PRIMARY;
    if (primary) primaries++;
    out[`/${o.id.replace(/~/g, "~0").replace(/\//g, "~1")}`] = paramOf(o, primary);
  }
  return out;
}

const cache = new Map<string, { src: readonly OutsideOption[] | null; ui: StepUI<OptionValues> }>();

/**
 * The step editor of outside tool `type`, from the descriptor's current
 * options (memoised per type until they change). A tool that isn't loaded gets
 * an editor with no options and a hint.
 */
export function outsideStepUI(type: string): StepUI<OptionValues> {
  const src = useModules.getState().byId[type]?.outside?.options ?? null;
  const hit = cache.get(type);
  if (hit && hit.src === src) return hit.ui;

  const options = optionList(src);
  function Editor({ value, onChange, vars }: StepEditorProps<OptionValues>) {
    const live = useModules((s) => s.byId[type]?.outside?.options ?? null);
    const list = optionList(live);
    if (list.length === 0) {
      return <p className={styles.hint}>{live === null ? "This tool isn't available." : "This tool has no options."}</p>;
    }
    return <OutsideOptionsForm options={list} values={value} onChange={onChange} compact vars={vars} />;
  }
  const ui: StepUI<OptionValues> = {
    type,
    parse: (json) => sanitizeValues(parseObject(json), options),
    Editor,
    params: outsideParams(options),
  };
  cache.set(type, { src, ui });
  return ui;
}
