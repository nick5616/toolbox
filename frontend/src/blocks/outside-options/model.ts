import type { OutsideOption } from "@/lib/api";

/** A value an outside tool's option can hold (the manifest's option types). */
export type OptionValue = string | number | boolean;
/** Option id → value: what a job or a pipeline step stores as its options. */
export type OptionValues = Record<string, OptionValue>;

const NONE: readonly OutsideOption[] = [];

/** The descriptor's options as an array (Go's nil slice arrives as null). */
export function optionList(list: readonly OutsideOption[] | null | undefined): readonly OutsideOption[] {
  return list ?? NONE;
}

/** An option's default, in the type its `type` uses. */
export function optionDefault(o: OutsideOption): OptionValue {
  switch (o.type) {
    case "number":
      return o.defaultNum;
    case "bool":
      return o.defaultBool;
    default:
      return o.defaultText;
  }
}

/** Every option at its default. */
export function defaultsOf(options: readonly OutsideOption[]): OptionValues {
  return Object.fromEntries(options.map((o) => [o.id, optionDefault(o)]));
}

function clampNumber(o: OutsideOption, n: number): number {
  let v = n;
  if (o.min !== null && v < o.min) v = o.min;
  if (o.max !== null && v > o.max) v = o.max;
  return v;
}

/** `v` as a valid value of option `o`; anything of the wrong type (or not among the choices) is the default. */
export function sanitizeValue(o: OutsideOption, v: unknown): OptionValue {
  switch (o.type) {
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? clampNumber(o, v) : o.defaultNum;
    case "bool":
      return typeof v === "boolean" ? v : o.defaultBool;
    case "choice": {
      const ok = typeof v === "string" && (o.choices ?? []).some((c) => c.value === v);
      return ok ? (v as string) : o.defaultText;
    }
    default:
      return typeof v === "string" ? v : o.defaultText;
  }
}

/** Saved or stored options over the defaults: known ids only, each sanitised. Never throws. */
export function sanitizeValues(saved: unknown, options: readonly OutsideOption[]): OptionValues {
  const src = saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(options.map((o) => [o.id, o.id in src ? sanitizeValue(o, src[o.id]) : optionDefault(o)]));
}

/** The value of `o` in `values`, or its default. */
export function valueOf(o: OutsideOption, values: OptionValues): OptionValue {
  const v = values[o.id];
  return v === undefined ? optionDefault(o) : v;
}

/** How a value reads in a summary ("On", "Subtitle file", "3"). */
export function valueText(o: OutsideOption, v: OptionValue): string {
  if (o.type === "bool") return v === true ? "On" : "Off";
  if (o.type === "choice") return (o.choices ?? []).find((c) => c.value === v)?.label ?? String(v);
  return String(v);
}

/** One line for a click-in: the options that differ from their defaults ("Subtitles: Burned in · Gaming mode: On"). */
export function optionsSummary(options: readonly OutsideOption[], values: OptionValues): string {
  const changed = options.filter((o) => valueOf(o, values) !== optionDefault(o));
  if (changed.length === 0) return "Defaults";
  return changed.map((o) => `${o.label}: ${valueText(o, valueOf(o, values))}`).join(" · ");
}
