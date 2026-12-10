/**
 * Review notes in progress (SPEC §9.2). They live in a module-level map keyed by item id + spec
 * version, so they survive tab switches within the session without touching the frozen store.
 */
import type { FoundryCriterion, FoundryManualTest, FoundryReviewNote, FoundrySpec } from "@/lib/api";

/** A spec with its nullable lists made arrays (Go sends null for empty ones). */
export type NSpec = Omit<FoundrySpec, "acceptance" | "manualTests" | "files" | "questions" | "notes"> & {
  acceptance: FoundryCriterion[];
  manualTests: Array<Omit<FoundryManualTest, "steps"> & { steps: string[] }>;
  files: string[];
  questions: string[];
  notes: FoundryReviewNote[];
};

export function nSpec(s: FoundrySpec): NSpec {
  return {
    ...s,
    acceptance: s.acceptance ?? [],
    manualTests: (s.manualTests ?? []).map((t) => ({ ...t, steps: t.steps ?? [] })),
    files: s.files ?? [],
    questions: s.questions ?? [],
    notes: s.notes ?? [],
  };
}

export interface DraftNote {
  id: number;
  /** A markdown block id, "A3", "M2" or "" (the whole spec). */
  anchor: string;
  quote: string;
  text: string;
}

export interface Draft {
  notes: DraftNote[];
  /** Answers to the spec's questions, by index. */
  answers: Record<number, string>;
  /** The general note (anchor ""). */
  general: string;
  nextId: number;
}

const drafts = new Map<string, Draft>();

export const draftKey = (itemId: string, version: number) => `${itemId}@${version}`;

export function emptyDraft(): Draft {
  return { notes: [], answers: {}, general: "", nextId: 1 };
}

export function getDraft(key: string): Draft {
  return drafts.get(key) ?? emptyDraft();
}

export function putDraft(key: string, d: Draft): void {
  if (d.notes.length === 0 && d.general === "" && Object.values(d.answers).every((a) => a === "")) drafts.delete(key);
  else drafts.set(key, d);
}

export function clearDraft(key: string): void {
  drafts.delete(key);
}

export function clearAllDrafts(): void {
  drafts.clear();
}

export const QUOTE_MAX = 200;
export const clip = (s: string) => s.trim().slice(0, QUOTE_MAX);

/** The notes SendBackSpec gets: the general note, answers as Q<n>, then the pinned notes. Empty ones are dropped. */
export function notesForSendBack(d: Draft, spec: Pick<FoundrySpec, "questions">): FoundryReviewNote[] {
  const out: FoundryReviewNote[] = [];
  if (d.general.trim()) out.push({ anchor: "", quote: "", text: d.general.trim() });
  (spec.questions ?? []).forEach((q, i) => {
    const a = (d.answers[i] ?? "").trim();
    if (a) out.push({ anchor: `Q${i + 1}`, quote: clip(q), text: a });
  });
  for (const n of d.notes) if (n.text.trim()) out.push({ anchor: n.anchor, quote: n.quote, text: n.text.trim() });
  return out;
}
