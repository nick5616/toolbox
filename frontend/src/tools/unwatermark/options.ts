import {
  UnwatermarkMethod,
  type UnwatermarkEstimateResult,
  type UnwatermarkFileResult,
  type UnwatermarkOptions,
  type UnwatermarkStepOptions,
  type UnwatermarkResult,
  type Watermark,
  type WatermarkRef,
} from "@/lib/api";

/** The step's `watermark` value that learns the logo from the run's own pictures. */
export const LEARN_HERE = "learn";
export const STRENGTH_RANGE = { min: 0.8, max: 1.2, step: 0.01 } as const;
export const NEEDS_LOOK_DEFAULT = 0.6;
/** Pictures the before/after strip offers. */
export const SAMPLE_COUNT = 6;
/** A logo needs this many pictures to be learned well. */
export const FEW_PICTURES = 8;

/** Mirrors Go's DefaultOptions() (modules/unwatermark). */
export const DEFAULT_REMOVE_OPTIONS: UnwatermarkOptions = {
  watermark: { id: "", tempId: "" },
  method: UnwatermarkMethod.MethodAuto,
  strength: 1,
  cleanEdges: true,
  solid: 0,
  needsLook: NEEDS_LOOK_DEFAULT,
  batchName: "",
  learn: false,
};

export const METHOD_OPTIONS: Array<{ value: UnwatermarkMethod; label: string; tip: string }> = [
  { value: UnwatermarkMethod.MethodAuto, label: "Auto", tip: "Un-blend where the logo is see-through, fill where it is solid" },
  { value: UnwatermarkMethod.MethodUnblend, label: "Un-blend only", tip: "Subtract the see-through logo; never invent pixels" },
  { value: UnwatermarkMethod.MethodFill, label: "Fill only", tip: "Fill the whole logo area from what is around it" },
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function clamp(v: unknown, d: number, lo: number, hi: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}

function method(v: unknown, d: UnwatermarkMethod): UnwatermarkMethod {
  return typeof v === "string" && (Object.values(UnwatermarkMethod) as string[]).includes(v) && v !== "" ? (v as UnwatermarkMethod) : d;
}

/** Saved options → valid options. The logo and the batch name are never remembered. */
export function sanitizeRemoveOptions(saved: unknown, d: UnwatermarkOptions = DEFAULT_REMOVE_OPTIONS): UnwatermarkOptions {
  const s = isRecord(saved) ? saved : {};
  return {
    watermark: { id: "", tempId: "" },
    method: method(s.method, d.method),
    strength: clamp(s.strength, d.strength, STRENGTH_RANGE.min, STRENGTH_RANGE.max),
    cleanEdges: typeof s.cleanEdges === "boolean" ? s.cleanEdges : d.cleanEdges,
    solid: clamp(s.solid, d.solid, 0, 1),
    needsLook: clamp(s.needsLook, d.needsLook, 0, 1),
    batchName: "",
    learn: false,
  };
}

/** The pipeline step's options, always valid. `watermark` is a saved logo's id or "learn". */
export function sanitizeUnwatermarkStep(v: unknown, d: UnwatermarkStepOptions): UnwatermarkStepOptions {
  const s = isRecord(v) ? v : {};
  const wm = typeof s.watermark === "string" && s.watermark.trim() !== "" ? s.watermark.trim() : d.watermark;
  return {
    watermark: wm,
    method: method(s.method, d.method),
    strength: clamp(s.strength, d.strength, STRENGTH_RANGE.min, STRENGTH_RANGE.max),
    cleanEdges: typeof s.cleanEdges === "boolean" ? s.cleanEdges : d.cleanEdges,
    needsLook: clamp(s.needsLook, d.needsLook, 0, 1),
  };
}

export function refOf(w: Watermark | null): WatermarkRef {
  return { id: w?.id ?? "", tempId: "" };
}

export function hasLogo(r: WatermarkRef): boolean {
  return r.id !== "" || r.tempId !== "";
}

/** "Clear" / "Faint" / "Not found": how sure the estimate is, in words. */
export function qualityWord(quality: number, found: boolean): "Clear" | "Faint" | "Not found" {
  if (!found || quality < 0.4) return "Not found";
  return quality >= 0.7 ? "Clear" : "Faint";
}

/** "Clean score" as a percentage, or "" when there is none. */
export function scoreText(score: number): string {
  return Number.isFinite(score) && score > 0 ? `${Math.round(score * 100)}% clean` : "";
}

/** Up to `n` pictures spread across the batch (first and last included). */
export function spreadSamples<T>(items: readonly T[], n: number = SAMPLE_COUNT): T[] {
  if (items.length <= n) return [...items];
  const out: T[] = [];
  for (let i = 0; i < n; i++) {
    const item = items[Math.round((i * (items.length - 1)) / (n - 1))];
    if (item !== undefined) out.push(item);
  }
  return out;
}

/** Longest side the backend accepts for a painted mask. */
export const MASK_EXPORT_CAP = 8192;

/** The mask PNG's size: the picture's own, capped at MASK_EXPORT_CAP on the long side. */
export function maskExportSize(w: number, h: number): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= MASK_EXPORT_CAP || long <= 0) return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  const k = MASK_EXPORT_CAP / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** A box on the displayed picture (fractions 0..1) → pixels of a picture of `w` × `h`. */
export function boxToPixels(fx0: number, fy0: number, fx1: number, fy1: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const x0 = Math.min(fx0, fx1);
  const y0 = Math.min(fy0, fy1);
  const x1 = Math.max(fx0, fx1);
  const y1 = Math.max(fy0, fy1);
  const c = (v: number) => Math.min(1, Math.max(0, v));
  return { x: Math.round(c(x0) * w), y: Math.round(c(y0) * h), w: Math.round((c(x1) - c(x0)) * w), h: Math.round((c(y1) - c(y0)) * h) };
}

export function parseEstimate(json: string | null | undefined): UnwatermarkEstimateResult | null {
  if (!json) return null;
  try {
    const v: unknown = JSON.parse(json);
    if (!isRecord(v) || typeof v.tempId !== "string" || !isRecord(v.watermark)) return null;
    return v as unknown as UnwatermarkEstimateResult;
  } catch {
    return null;
  }
}

export function parseRemoveResult(json: string | null | undefined): UnwatermarkResult | null {
  if (!json) return null;
  try {
    const v: unknown = JSON.parse(json);
    if (!isRecord(v) || typeof v.folder !== "string") return null;
    const files = Array.isArray(v.files) ? (v.files.filter((f) => isRecord(f) && typeof f.input === "string") as unknown as UnwatermarkFileResult[]) : [];
    const needsLook = Array.isArray(v.needsLook) ? v.needsLook.filter((p): p is string => typeof p === "string") : [];
    return { folder: v.folder, files, needsLook, warning: typeof v.warning === "string" ? v.warning : "" };
  } catch {
    return null;
  }
}
