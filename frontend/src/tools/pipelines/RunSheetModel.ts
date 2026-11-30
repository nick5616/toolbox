import type { Accepts, PipelineParam } from "@/lib/api";
import { acceptsPath } from "@/tools/_kit/accepts";

// Which inputs a pipeline run takes (shared by the Run sheet and the shell's drop routing).

export function isLink(input: string): boolean {
  return /^https?:\/\//i.test(input.trim());
}

/** True when a run of a pipeline taking `accepts` can use this path or link. */
export function inputAccepted(accepts: Accepts, input: string): boolean {
  if (isLink(input)) return accepts.urls;
  if (accepts.any) return true;
  const exts = accepts.extensions ?? [];
  // A path without an extension is taken as a folder: the run uses the files
  // at its top level that the pipeline reads (the runner expands it).
  return exts.length > 0 && (acceptsPath(exts, input) || isFolderLike(input));
}

/** True for a path whose last part has no extension ("D:/Captures/CS2"). */
export function isFolderLike(input: string): boolean {
  const last = input.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return last !== "" && !last.includes(".");
}

/** True when the pipeline takes at least one file path. */
export function takesPaths(accepts: Accepts): boolean {
  return accepts.any || (accepts.extensions ?? []).length > 0;
}

/**
 * "Voice: am_adam · Speed: 1.1": the run parameters a run used, read from its
 * items' variables (the runner adds them to every item). "" when the run
 * carries none (older runs, or a pipeline without run parameters).
 */
export function runParamsText(params: ReadonlyArray<Pick<PipelineParam, "name" | "label" | "type">>, items: ReadonlyArray<{ vars: Record<string, string> }>): string {
  const vars = items.find((i) => params.some((p) => i.vars[p.name] !== undefined))?.vars;
  if (!vars) return "";
  const show = (p: Pick<PipelineParam, "name" | "type">, v: string) => (p.type === "toggle" ? (/^(true|yes|on|1)$/i.test(v) ? "On" : "Off") : v);
  return params
    .filter((p) => vars[p.name] !== undefined)
    .map((p) => `${p.label}: ${show(p, vars[p.name] ?? "")}`)
    .join(" · ");
}

export function mergeInputs(a: readonly string[], b: readonly string[]): string[] {
  const seen = new Set(a);
  const out = [...a];
  for (const x of b) {
    if (!seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}
