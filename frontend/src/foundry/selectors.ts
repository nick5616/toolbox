/**
 * Derived, pure helpers over Foundry's store (Phase 26 F5): queue filtering and grouping, stage and project
 * counts, and the fractional priority a drag lands on. No React, no store reads; callers pass what they have.
 */
import { FoundryStage, type FoundryItem } from "@/lib/api";
import { STAGE_FAMILY, isRunning, isTerminal, needsYou, sortQueue, type StageFamily } from "./state";

/** The 13 nodes of the Conduit (abandoned items are not a stage of the flow). */
export const CONDUIT_STAGES: readonly FoundryStage[] = [
  FoundryStage.StageQueued,
  FoundryStage.StageSpeccing,
  FoundryStage.StageSpecReview,
  FoundryStage.StageBuilding,
  FoundryStage.StageVerifying,
  FoundryStage.StageFixing,
  FoundryStage.StageYourCheck,
  FoundryStage.StageReworking,
  FoundryStage.StageReady,
  FoundryStage.StageDeploying,
  FoundryStage.StageDone,
  FoundryStage.StagePaused,
  FoundryStage.StageStuck,
];

/** A stage's order: the number of marks on its glyph's ring (abandoned = 0, a struck ring). */
export const STAGE_ORDINAL: Readonly<Record<FoundryStage, number>> = {
  [FoundryStage.StageQueued]: 1,
  [FoundryStage.StageSpeccing]: 2,
  [FoundryStage.StageSpecReview]: 3,
  [FoundryStage.StageBuilding]: 4,
  [FoundryStage.StageVerifying]: 5,
  [FoundryStage.StageFixing]: 6,
  [FoundryStage.StageYourCheck]: 7,
  [FoundryStage.StageReworking]: 8,
  [FoundryStage.StageReady]: 9,
  [FoundryStage.StageDeploying]: 10,
  [FoundryStage.StageDone]: 11,
  [FoundryStage.StagePaused]: 12,
  [FoundryStage.StageStuck]: 13,
  [FoundryStage.StageAbandoned]: 0,
  [FoundryStage.$zero]: 0,
};

export const FAMILIES: ReadonlyArray<{ id: StageFamily; label: string }> = [
  { id: "spec", label: "Spec" },
  { id: "build", label: "Build" },
  { id: "verify", label: "Verify" },
  { id: "you", label: "You" },
  { id: "done", label: "Done" },
];

/** The light a stage glows in (SPEC §8.1). */
export type StageTone = "ichor" | "aether" | "verdigris" | "sunstone" | "ember" | "pearl" | "plain";

export function stageTone(s: FoundryStage): StageTone {
  if (s === FoundryStage.StageStuck) return "ember";
  if (needsYou(s)) return "sunstone";
  if (s === FoundryStage.StageDone) return "pearl";
  if (s === FoundryStage.StagePaused || s === FoundryStage.StageQueued || s === FoundryStage.StageAbandoned) return "plain";
  switch (STAGE_FAMILY[s]) {
    case "spec":
      return "ichor";
    case "build":
      return "aether";
    case "verify":
      return "verdigris";
    default:
      return "plain";
  }
}

export function familyTone(f: StageFamily): StageTone {
  const tones: Record<StageFamily, StageTone> = { spec: "ichor", build: "aether", verify: "verdigris", you: "sunstone", done: "pearl" };
  return tones[f];
}

export interface QueueFilter {
  projectId: string;
  stage: FoundryStage | "";
  family: StageFamily | "";
  search: string;
}

/** The text a search matches: ID, title, request and project name. */
function haystack(it: FoundryItem, projectName: string): string {
  return `${it.id} ${it.title} ${it.request} ${projectName}`.toLowerCase();
}

export function filterItems(items: readonly FoundryItem[], f: QueueFilter, projectName: (id: string) => string = () => ""): FoundryItem[] {
  const q = f.search.trim().toLowerCase();
  return items.filter((it) => {
    if (f.projectId && it.projectId !== f.projectId) return false;
    if (f.stage && it.stage !== f.stage) return false;
    if (f.family && STAGE_FAMILY[it.stage] !== f.family) return false;
    if (q && !haystack(it, projectName(it.projectId)).includes(q)) return false;
    return true;
  });
}

/** Go's nil slices arrive as null (the store normalises them, the generated types don't know): a list that is never null. */
export function list<T>(a: readonly T[] | null | undefined): T[] {
  return a ? [...a] : [];
}

export function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export interface QueueGroups {
  needs: FoundryItem[];
  running: FoundryItem[];
  queued: FoundryItem[];
  paused: FoundryItem[];
  /** Finished (done or abandoned) today, newest first. */
  today: FoundryItem[];
  /** Finished before today, newest first. */
  earlier: FoundryItem[];
}

const finishedAt = (it: FoundryItem) => it.doneAt || it.updatedAt;

/** Needs you first (gold edge), then running, then queued by priority, then paused; finished items fold. */
export function groupQueue(items: readonly FoundryItem[], now: number): QueueGroups {
  const g: QueueGroups = { needs: [], running: [], queued: [], paused: [], today: [], earlier: [] };
  const day = startOfDay(now);
  const fin: FoundryItem[] = [];
  for (const it of sortQueue(items)) {
    if (needsYou(it.stage)) g.needs.push(it);
    else if (isRunning(it.stage)) g.running.push(it);
    else if (it.stage === FoundryStage.StageQueued) g.queued.push(it);
    else if (it.stage === FoundryStage.StagePaused) g.paused.push(it);
    else if (isTerminal(it.stage)) fin.push(it);
  }
  fin.sort((a, b) => finishedAt(b) - finishedAt(a));
  for (const it of fin) (finishedAt(it) >= day ? g.today : g.earlier).push(it);
  return g;
}

/** The order J/K walks: the visible rows top to bottom (folded groups only when open). */
export function flatOrder(g: QueueGroups, todayOpen: boolean, earlierOpen: boolean): FoundryItem[] {
  return [...g.needs, ...g.running, ...g.queued, ...g.paused, ...(todayOpen ? g.today : []), ...(earlierOpen ? g.earlier : [])];
}

export function stageCounts(items: readonly FoundryItem[]): Partial<Record<FoundryStage, number>> {
  const out: Partial<Record<FoundryStage, number>> = {};
  for (const it of items) out[it.stage] = (out[it.stage] ?? 0) + 1;
  return out;
}

/** Counts per family (abandoned items are not counted). */
export function familyCounts(items: readonly FoundryItem[]): Record<StageFamily, number> {
  const out: Record<StageFamily, number> = { spec: 0, build: 0, verify: 0, you: 0, done: 0 };
  for (const it of items) if (it.stage !== FoundryStage.StageAbandoned) out[STAGE_FAMILY[it.stage]]++;
  return out;
}

export interface ProjectCount {
  open: number;
  needs: number;
  running: number;
}

/** Open (not finished) items, needs-you items and running items per project. */
export function projectCounts(items: readonly FoundryItem[]): Record<string, ProjectCount> {
  const out: Record<string, ProjectCount> = {};
  for (const it of items) {
    const c = (out[it.projectId] ??= { open: 0, needs: 0, running: 0 });
    if (isTerminal(it.stage)) continue;
    c.open++;
    if (needsYou(it.stage)) c.needs++;
    if (isRunning(it.stage)) c.running++;
  }
  return out;
}

/** The priority that puts an item between two neighbours (either may be missing). */
export function priorityBetween(prev: number | undefined, next: number | undefined): number {
  if (prev !== undefined && next !== undefined) return prev === next ? prev + 1e-6 : (prev + next) / 2;
  if (next !== undefined) return next - 1;
  if (prev !== undefined) return prev + 1;
  return 1;
}

/** The priority for moving `id` to `index` within `queued` (the queued group, in order, `id` included); null = no change. */
export function priorityForMove(queued: readonly FoundryItem[], id: string, index: number): number | null {
  const from = queued.findIndex((q) => q.id === id);
  if (from < 0) return null;
  const rest = queued.filter((q) => q.id !== id);
  const at = Math.max(0, Math.min(index, rest.length));
  if (at === from) return null;
  return priorityBetween(rest[at - 1]?.priority, rest[at]?.priority);
}

/** A permission mode as people say it ("default" is a read-only run: Read, Grep, Glob). */
export function modeLabel(mode: string): string {
  switch (mode) {
    case "bypassPermissions":
      return "Bypass";
    case "acceptEdits":
      return "Accept edits";
    case "auto":
      return "Auto";
    case "default":
    case "plan":
      return "Read-only";
    default:
      return mode;
  }
}
