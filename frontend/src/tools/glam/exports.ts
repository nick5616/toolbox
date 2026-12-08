/**
 * The options each export submits (SPEC §7.5, §8.2). Pure: the view and the tests build the same `GlamOptions`.
 * "Save all photos" is one job per photo, each with that photo's own look; a strip is one job with 2–4 photos.
 */
import { GlamAction, type GlamOptions } from "@/lib/api";
import type { GlamLook } from "@/glam/types";
import { effectiveOf, type PhotoDoc } from "./doc";

export type Format = "same" | "jpg" | "png" | "webp";
export const FORMATS: ReadonlyArray<{ value: Format; label: string }> = [
  { value: "same", label: "Same as the photo" },
  { value: "jpg", label: "JPEG" },
  { value: "png", label: "PNG" },
  { value: "webp", label: "WebP" },
];

/** The options every export shares: the effective look (stack merged), Amount, seed and which faces. */
export function baseOptions(doc: PhotoDoc, format: Format): GlamOptions | null {
  const e = effectiveOf(doc);
  if (!e) return null;
  return {
    action: GlamAction.ActionSave,
    lookJson: JSON.stringify(e.look),
    amount: doc.amount,
    seed: doc.seed,
    faces: { mode: doc.pick.mode, ids: [...doc.pick.ids] },
    format,
  };
}

export function saveOptions(doc: PhotoDoc, format: Format): GlamOptions | null {
  return baseOptions(doc, format);
}

export interface GridChoice {
  looks: GlamLook[];
  cols: number;
  labels: boolean;
}

/** A look grid: 4..16 looks, 2..4 columns. */
export function gridOptions(doc: PhotoDoc, format: Format, g: GridChoice): GlamOptions | null {
  const base = baseOptions(doc, format);
  if (!base || g.looks.length < 4 || g.looks.length > 16) return null;
  return {
    ...base,
    action: GlamAction.ActionGrid,
    lookJson: "",
    grid: { looksJson: g.looks.map((l) => JSON.stringify(l)), amounts: [], cols: Math.min(4, Math.max(2, g.cols)), labels: g.labels },
  };
}

export function moveOptions(doc: PhotoDoc, format: Format, seconds: number, gif: boolean): GlamOptions | null {
  const base = baseOptions(doc, format);
  if (!base) return null;
  return { ...base, action: GlamAction.ActionMove, move: { seconds: Math.min(10, Math.max(2, Math.round(seconds))), gif } };
}

export function compareOptions(doc: PhotoDoc, format: Format, layout: "side" | "split"): GlamOptions | null {
  const base = baseOptions(doc, format);
  if (!base) return null;
  return { ...base, action: GlamAction.ActionCompare, compare: { layout } };
}

export function stripOptions(doc: PhotoDoc, format: Format, text: string): GlamOptions | null {
  const base = baseOptions(doc, format);
  if (!base) return null;
  return { ...base, action: GlamAction.ActionStrip, strip: { text: text.slice(0, 40) } };
}
