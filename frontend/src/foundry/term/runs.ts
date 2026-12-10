/** Run records as the Terminal and Runs tabs show them. Pure helpers. */
import type { FoundryCost, FoundryRunRecord } from "@/lib/api";

export const RUN_KIND_LABEL: Readonly<Record<string, string>> = {
  spec: "Spec",
  "quick-spec": "Quick spec",
  build: "Build",
  fix: "Fix",
  rework: "Rework",
  escalate: "Escalated fix",
  verify: "Verify",
  critic: "Critic",
  retro: "Retro",
  scout: "Scout",
  triage: "Triage",
  tests: "Tests",
  deploy: "Deploy",
};

export function runKindLabel(kind: string): string {
  return RUN_KIND_LABEL[kind] ?? (kind || "Run");
}

export const RUN_STATUS_LABEL: Readonly<Record<string, string>> = {
  running: "Running",
  ok: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
  interrupted: "Interrupted",
};

export function runStatusLabel(status: string): string {
  return RUN_STATUS_LABEL[status] ?? status;
}

export function runStatusTone(status: string): "aether" | "verdigris" | "ember" | "sunstone" | "pearl" {
  switch (status) {
    case "running":
      return "aether";
    case "ok":
      return "verdigris";
    case "failed":
      return "ember";
    case "interrupted":
      return "sunstone";
    default:
      return "pearl";
  }
}

/** Cache-read share of a cost, 0..1: cacheRead / (in + cacheRead + cacheWrite). */
export function cacheShare(c: Pick<FoundryCost, "inTokens" | "cacheRead" | "cacheWrite">): number {
  const total = c.inTokens + c.cacheRead + c.cacheWrite;
  return total > 0 ? c.cacheRead / total : 0;
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** Newest first; the running run (if any) leads. */
export function sortRuns(runs: readonly FoundryRunRecord[]): FoundryRunRecord[] {
  return [...runs].sort((a, b) => {
    const ar = a.status === "running" ? 1 : 0;
    const br = b.status === "running" ? 1 : 0;
    return br - ar || b.startedAt - a.startedAt;
  });
}

/** The run to show when the user hasn't picked one: the live one, else the newest agent run, else the newest. */
export function defaultRun(runs: readonly FoundryRunRecord[]): FoundryRunRecord | null {
  const sorted = sortRuns(runs);
  return sorted.find((r) => r.status === "running") ?? sorted.find((r) => r.billing !== "") ?? sorted[0] ?? null;
}

/** Replaces or adds a record by id. */
export function upsertRun(runs: readonly FoundryRunRecord[], r: FoundryRunRecord): FoundryRunRecord[] {
  const i = runs.findIndex((x) => x.id === r.id);
  if (i < 0) return [...runs, r];
  const next = [...runs];
  next[i] = r;
  return next;
}

/** Wall time of a run: recorded cost, else end - start (or now - start while running). */
export function runWallMs(r: FoundryRunRecord, now: number): number {
  if (r.cost.wallMs > 0) return r.cost.wallMs;
  const end = r.endedAt > 0 ? r.endedAt : r.status === "running" ? now : r.startedAt;
  return Math.max(0, end - r.startedAt);
}
