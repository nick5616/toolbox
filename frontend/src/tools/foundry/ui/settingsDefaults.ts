/** The run kinds Settings lists and their defaults (SPEC §5.3; mirrors `DefaultSettings` in core/foundry/types.go). */
import { FoundryRunKind, type FoundryStageModels } from "@/lib/api";

export interface KindRow {
  kind: string;
  label: string;
  tip: string;
}

export const KIND_ROWS: readonly KindRow[] = [
  { kind: FoundryRunKind.KindSpec, label: "Spec", tip: "Reads the code and writes the spec" },
  { kind: FoundryRunKind.KindQuickSpec, label: "Spec (quick)", tip: "A short spec for Quick items" },
  { kind: FoundryRunKind.KindBuild, label: "Build", tip: "Implements the spec and its tests" },
  { kind: FoundryRunKind.KindFix, label: "Fix", tip: "Fixes what verifying found" },
  { kind: FoundryRunKind.KindRework, label: "Rework", tip: "Fixes what you marked in your check" },
  { kind: FoundryRunKind.KindEscalate, label: "Escalated fix", tip: "One Opus attempt after the fix loops fail" },
  { kind: FoundryRunKind.KindVerify, label: "Verify", tip: "Runs the tests and sorts out failures" },
  { kind: FoundryRunKind.KindCritic, label: "Critic", tip: "An optional second look at the diff" },
  { kind: FoundryRunKind.KindRetro, label: "Retro", tip: "Proposes lessons when an item is done" },
  { kind: FoundryRunKind.KindScout, label: "Scout", tip: "Looks for improvements to the playbook" },
  { kind: FoundryRunKind.KindTriage, label: "Triage", tip: "Turns test failures into small tickets" },
];

export const MODEL_CHOICES = ["opus", "sonnet", "haiku"] as const;
export const EFFORT_CHOICES = ["low", "medium", "high", "xhigh", "max"] as const;

export const DEFAULT_MODELS: Readonly<FoundryStageModels> = {
  models: {
    spec: "opus", "quick-spec": "sonnet", build: "sonnet", fix: "sonnet", rework: "sonnet", escalate: "opus",
    verify: "haiku", critic: "sonnet", retro: "haiku", scout: "opus", triage: "haiku",
  },
  efforts: {
    spec: "high", "quick-spec": "medium", build: "medium", fix: "medium", rework: "medium", escalate: "high",
    verify: "low", critic: "medium", retro: "low", scout: "high", triage: "low",
  },
  caps: {
    spec: 3, "quick-spec": 1, build: 6, fix: 3, rework: 3, escalate: 4, verify: 0.5, critic: 1, retro: 0.2, scout: 3, triage: 0.1,
  },
};

/** The model/effort/cap Settings shows for a kind (the saved value, else the default). */
export function rowValue(sm: FoundryStageModels, kind: string): { model: string; effort: string; cap: number } {
  return {
    model: sm.models?.[kind] ?? DEFAULT_MODELS.models?.[kind] ?? "sonnet",
    effort: sm.efforts?.[kind] ?? DEFAULT_MODELS.efforts?.[kind] ?? "medium",
    cap: sm.caps?.[kind] ?? DEFAULT_MODELS.caps?.[kind] ?? 1,
  };
}

/** A copy of the models with one kind's field changed. Every kind is written out, so a partly empty table is completed. */
export function withRow(sm: FoundryStageModels, kind: string, patch: Partial<{ model: string; effort: string; cap: number }>): FoundryStageModels {
  const out: { models: Record<string, string>; efforts: Record<string, string>; caps: Record<string, number> } = { models: {}, efforts: {}, caps: {} };
  for (const r of KIND_ROWS) {
    const v = { ...rowValue(sm, r.kind), ...(r.kind === kind ? patch : {}) };
    out.models[r.kind] = v.model;
    out.efforts[r.kind] = v.effort;
    out.caps[r.kind] = v.cap;
  }
  return out;
}
