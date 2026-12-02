/**
 * Labels (docs/specs/picks-free.md §3): marks the user puts on pictures
 * besides pick / reject. "fav" (Favorite, a heart) is built in; up to
 * MAX_LABELS more are the session's own (`doc.labels`), each with a name and
 * one of LABEL_COLORS. A picture's `labels` hold ids. Labels never change a
 * picture's state and nothing but the user changes them. Pure; no React.
 * Mirrors modules/picks/document.go (Label, LabelFav, LabelColors).
 */
import type { Doc, Item, Label } from "./logic";

export const FAV = "fav";
export const MAX_LABELS = 9;
export const MAX_LABEL_NAME = 32;
export const LABEL_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray"] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

/** A label as the UI lists it (Favorite first). */
export interface LabelInfo {
  id: string;
  name: string;
  color: LabelColor;
  builtin: boolean;
}

export const FAVORITE: LabelInfo = { id: FAV, name: "Favorite", color: "pink", builtin: true };

function asColor(c: string): LabelColor {
  return (LABEL_COLORS as readonly string[]).includes(c) ? (c as LabelColor) : "gray";
}

/** Every label of the session: Favorite, then the session's own in their order. */
export function labelsOf(doc: Pick<Doc, "labels">): LabelInfo[] {
  return [FAVORITE, ...(doc.labels ?? []).map((l) => ({ id: l.id, name: l.name, color: asColor(l.color), builtin: false }))];
}

export function hasLabel(it: Pick<Item, "labels"> | undefined, id: string): boolean {
  return !!it?.labels?.includes(id);
}

export function isFavorite(it: Pick<Item, "labels"> | undefined): boolean {
  return hasLabel(it, FAV);
}

/** Pictures carrying label `id`, in session order. */
export function withLabel(doc: Doc, id: string): number[] {
  const out: number[] = [];
  doc.items.forEach((it, i) => {
    if (hasLabel(it, id)) out.push(i);
  });
  return out;
}

/** Puts label `id` on (on = true) or off every picture in `items`. Same document when nothing changes or the label doesn't exist. */
export function setLabel(doc: Doc, items: readonly number[], id: string, on: boolean): Doc {
  if (id !== FAV && !(doc.labels ?? []).some((l) => l.id === id)) return doc;
  let next: Item[] | null = null;
  for (const i of items) {
    const it = doc.items[i];
    if (!it || hasLabel(it, id) === on) continue;
    next ??= doc.items.slice();
    const ls = it.labels ?? [];
    next[i] = { ...it, labels: on ? [...ls, id] : ls.filter((l) => l !== id) };
  }
  return next ? { ...doc, items: next } : doc;
}

/** Toggles label `id` on `items`: on for all unless every one already has it, then off for all. */
export function toggleLabel(doc: Doc, items: readonly number[], id: string): Doc {
  const all = items.length > 0 && items.every((i) => hasLabel(doc.items[i], id));
  return setLabel(doc, items, id, !all);
}

/** A new id for a label named `name` ("For the album" -> "for-the-album", then "-2", …). */
export function labelId(doc: Pick<Doc, "labels">, name: string): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 20) || "label";
  const taken = new Set([FAV, ...(doc.labels ?? []).map((l) => l.id)]);
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) {
    const id = `${base}-${k}`;
    if (!taken.has(id)) return id;
  }
}

/** Why a label can't be added ("" = it can). */
export function addLabelProblem(doc: Pick<Doc, "labels">, name: string): string {
  const n = [...name.trim()].length;
  if (n === 0) return "Give the label a name";
  if (n > MAX_LABEL_NAME) return `Up to ${MAX_LABEL_NAME} characters`;
  if ((doc.labels ?? []).length >= MAX_LABELS) return `Up to ${MAX_LABELS} labels of your own`;
  if (labelsOf(doc).some((l) => l.name.toLowerCase() === name.trim().toLowerCase())) return "There's a label with that name";
  return "";
}

/** The first colour no label uses yet (else gray). */
export function nextColor(doc: Pick<Doc, "labels">): LabelColor {
  const used = new Set((doc.labels ?? []).map((l) => l.color));
  return LABEL_COLORS.find((c) => c !== "pink" && !used.has(c)) ?? "gray";
}

/** Adds a label; returns the document and its id ("" with the same document when addLabelProblem says no). */
export function addLabel(doc: Doc, name: string, color?: LabelColor): { doc: Doc; id: string } {
  if (addLabelProblem(doc, name)) return { doc, id: "" };
  const id = labelId(doc, name);
  const label: Label = { id, name: name.trim(), color: color ?? nextColor(doc) };
  return { doc: { ...doc, labels: [...(doc.labels ?? []), label] }, id };
}

/** Renames and/or recolours one of the session's own labels. */
export function editLabel(doc: Doc, id: string, patch: { name?: string; color?: LabelColor }): Doc {
  const labels = doc.labels ?? [];
  const at = labels.findIndex((l) => l.id === id);
  const cur = labels[at];
  if (!cur) return doc;
  const name = patch.name?.trim();
  const next: Label = { ...cur, ...(name && [...name].length <= MAX_LABEL_NAME ? { name } : {}), ...(patch.color ? { color: patch.color } : {}) };
  if (next.name === cur.name && next.color === cur.color) return doc;
  const out = labels.slice();
  out[at] = next;
  return { ...doc, labels: out };
}

/** Deletes one of the session's own labels and takes it off every picture. */
export function deleteLabel(doc: Doc, id: string): Doc {
  if (!(doc.labels ?? []).some((l) => l.id === id)) return doc;
  const items = doc.items.map((it) => (hasLabel(it, id) ? { ...it, labels: (it.labels ?? []).filter((l) => l !== id) } : it));
  return { ...doc, items, labels: (doc.labels ?? []).filter((l) => l.id !== id) };
}
