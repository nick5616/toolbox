/**
 * Foundry's one store (Phase 26, SPEC §13). Fed by FoundryService calls and the
 * foundry:* events; every Foundry component reads it. Frozen after Wave 0:
 * packages may add selectors/helpers in their own files, not change this shape.
 *
 * Go's nil slices arrive as null; normalize* turns them into arrays once, here.
 */
import { create } from "zustand";
import {
  FoundryService,
  FoundryStage,
  type FoundryItem,
  type FoundryManualTest,
  type FoundryProject,
  type FoundryRunRecord,
  type FoundrySettings,
  type FoundrySpec,
  type FoundryStatus,
} from "@/lib/api";
import { on } from "@/lib/events";

export const FOUNDRY_MODULE_ID = "foundry";

/** The main areas of the tool. */
export type FoundryScreen = "forge" | "ledger" | "playbook" | "settings";
/** The chamber's tabs (keys 1–5). */
export type ChamberTab = "spec" | "terminal" | "checks" | "changes" | "runs";
export const CHAMBER_TABS: readonly ChamberTab[] = ["spec", "terminal", "checks", "changes", "runs"];

/** The five stage families the Conduit collapses to at 960 px (SPEC §8.2). */
export type StageFamily = "spec" | "build" | "verify" | "you" | "done";

export const STAGE_ORDER: readonly FoundryStage[] = [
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
  FoundryStage.StageAbandoned,
  FoundryStage.StageStuck,
];

export const STAGE_LABEL: Readonly<Record<FoundryStage, string>> = {
  [FoundryStage.StageQueued]: "Queued",
  [FoundryStage.StageSpeccing]: "Writing spec",
  [FoundryStage.StageSpecReview]: "Spec review",
  [FoundryStage.StageBuilding]: "Building",
  [FoundryStage.StageVerifying]: "Verifying",
  [FoundryStage.StageFixing]: "Fixing",
  [FoundryStage.StageYourCheck]: "Your check",
  [FoundryStage.StageReworking]: "Reworking",
  [FoundryStage.StageReady]: "Ready to deploy",
  [FoundryStage.StageDeploying]: "Deploying",
  [FoundryStage.StageDone]: "Done",
  [FoundryStage.StagePaused]: "Paused",
  [FoundryStage.StageAbandoned]: "Abandoned",
  [FoundryStage.StageStuck]: "Stuck",
  [FoundryStage.$zero]: "",
};

export const STAGE_FAMILY: Readonly<Record<FoundryStage, StageFamily>> = {
  [FoundryStage.StageQueued]: "spec",
  [FoundryStage.StageSpeccing]: "spec",
  [FoundryStage.StageSpecReview]: "you",
  [FoundryStage.StageBuilding]: "build",
  [FoundryStage.StageVerifying]: "verify",
  [FoundryStage.StageFixing]: "build",
  [FoundryStage.StageYourCheck]: "you",
  [FoundryStage.StageReworking]: "build",
  [FoundryStage.StageReady]: "you",
  [FoundryStage.StageDeploying]: "verify",
  [FoundryStage.StageDone]: "done",
  [FoundryStage.StagePaused]: "you",
  [FoundryStage.StageAbandoned]: "done",
  [FoundryStage.StageStuck]: "you",
  [FoundryStage.$zero]: "spec",
};

export function isGate(s: FoundryStage): boolean {
  return s === FoundryStage.StageSpecReview || s === FoundryStage.StageYourCheck || s === FoundryStage.StageReady;
}
export function needsYou(s: FoundryStage): boolean {
  return isGate(s) || s === FoundryStage.StageStuck;
}
export function isTerminal(s: FoundryStage): boolean {
  return s === FoundryStage.StageDone || s === FoundryStage.StageAbandoned;
}
/** Stages where an agent or command is (or should be) running. */
export function isRunning(s: FoundryStage): boolean {
  return (
    s === FoundryStage.StageSpeccing ||
    s === FoundryStage.StageBuilding ||
    s === FoundryStage.StageVerifying ||
    s === FoundryStage.StageFixing ||
    s === FoundryStage.StageReworking ||
    s === FoundryStage.StageDeploying
  );
}

// ── normalisation ──

function normTest(t: FoundryManualTest): FoundryManualTest {
  return { ...t, steps: t.steps ?? [], shots: t.shots ?? [] };
}

export function normalizeSpec(s: FoundrySpec): FoundrySpec {
  return {
    ...s,
    acceptance: s.acceptance ?? [],
    manualTests: (s.manualTests ?? []).map(normTest),
    files: s.files ?? [],
    questions: s.questions ?? [],
    notes: s.notes ?? [],
  };
}

export function normalizeItem(it: FoundryItem): FoundryItem {
  return {
    ...it,
    spec: it.spec ? normalizeSpec(it.spec) : null,
    checks: (it.checks ?? []).map(normTest),
    commits: it.commits ?? [],
    touched: it.touched ?? [],
    critic: it.critic ?? [],
  };
}

export function normalizeProject(p: FoundryProject): FoundryProject {
  const sc = p.scan;
  return {
    ...p,
    testCmd: p.testCmd ?? [],
    buildCmd: p.buildCmd ?? [],
    lintCmd: p.lintCmd ?? [],
    devCmd: p.devCmd ?? [],
    deployCmd: p.deployCmd ?? [],
    allowBash: p.allowBash ?? [],
    models: { models: p.models?.models ?? {}, efforts: p.models?.efforts ?? {}, caps: p.models?.caps ?? {} },
    scan: {
      ...sc,
      dirtyFiles: sc.dirtyFiles ?? [],
      remotes: sc.remotes ?? [],
      stack: sc.stack ?? [],
      testCmd: sc.testCmd ?? [],
      buildCmd: sc.buildCmd ?? [],
      lintCmd: sc.lintCmd ?? [],
      devCmd: sc.devCmd ?? [],
      docs: sc.docs ?? [],
      topFolders: sc.topFolders ?? [],
    },
  };
}

export const EMPTY_STATUS: FoundryStatus = {
  running: 0,
  maxAgents: 4,
  needsYou: 0,
  queued: 0,
  todayUsd: 0,
  todayApiUsd: 0,
  billing: "plan",
  planRestsUntil: 0,
  paused: false,
  budgetHit: "",
  ready: false,
  problem: "",
  proposedLessons: 0,
};

/** Queue order: needs you first, then running, then queued by priority, then the rest; done last. */
export function queueRank(it: FoundryItem): number {
  if (needsYou(it.stage)) return 0;
  if (isRunning(it.stage)) return 1;
  if (it.stage === FoundryStage.StageQueued) return 2;
  if (it.stage === FoundryStage.StagePaused) return 3;
  return 4;
}

export function sortQueue(items: readonly FoundryItem[]): FoundryItem[] {
  return [...items].sort((a, b) => queueRank(a) - queueRank(b) || a.priority - b.priority || a.createdAt - b.createdAt);
}

export interface FoundryStore {
  loaded: boolean;
  error: string;
  status: FoundryStatus;
  settings: FoundrySettings | null;
  projects: Record<string, FoundryProject>;
  projectOrder: string[]; // by name
  items: Record<string, FoundryItem>;
  /** Latest run per item (for activity lines), from foundry:run. */
  lastRun: Record<string, FoundryRunRecord>;

  // UI state
  screen: FoundryScreen;
  selected: string; // item id, "" = none
  tab: ChamberTab;
  projectFilter: string; // "" = all
  stageFilter: FoundryStage | "";
  search: string;

  setScreen: (s: FoundryScreen) => void;
  select: (id: string, tab?: ChamberTab) => void;
  setTab: (t: ChamberTab) => void;
  setProjectFilter: (id: string) => void;
  setStageFilter: (s: FoundryStage | "") => void;
  setSearch: (q: string) => void;

  load: () => Promise<void>;
  refreshItems: (ids: string[]) => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  putItem: (it: FoundryItem) => void;
  putProject: (p: FoundryProject) => void;
  dropItems: (ids: string[]) => void;
  setStatus: (s: FoundryStatus) => void;
  putRun: (r: FoundryRunRecord) => void;
}

function sortedProjectIds(ps: Record<string, FoundryProject>): string[] {
  return Object.values(ps)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((p) => p.id);
}

export const useFoundry = create<FoundryStore>((set, get) => ({
  loaded: false,
  error: "",
  status: EMPTY_STATUS,
  settings: null,
  projects: {},
  projectOrder: [],
  items: {},
  lastRun: {},
  screen: "forge",
  selected: "",
  tab: "spec",
  projectFilter: "",
  stageFilter: "",
  search: "",

  setScreen: (screen) => set({ screen }),
  select: (selected, tab) => set(tab ? { selected, tab } : { selected }),
  setTab: (tab) => set({ tab }),
  setProjectFilter: (projectFilter) => set({ projectFilter }),
  setStageFilter: (stageFilter) => set({ stageFilter }),
  setSearch: (search) => set({ search }),

  load: async () => {
    try {
      const [status, settings, projects, items] = await Promise.all([
        FoundryService.Status(),
        FoundryService.Settings(),
        FoundryService.Projects(),
        FoundryService.Items({ projectId: "", stages: [], search: "", doneSince: 0, limit: 0 }),
      ]);
      const ps: Record<string, FoundryProject> = {};
      for (const p of projects ?? []) ps[p.id] = normalizeProject(p);
      const its: Record<string, FoundryItem> = {};
      for (const it of items ?? []) its[it.id] = normalizeItem(it);
      set({ loaded: true, error: "", status, settings, projects: ps, projectOrder: sortedProjectIds(ps), items: its });
    } catch (e) {
      set({ loaded: true, error: e instanceof Error ? e.message : String(e) });
    }
  },
  refreshItems: async (ids) => {
    const got = await Promise.all(ids.map((id) => FoundryService.Item(id).catch(() => null)));
    const items = { ...get().items };
    got.forEach((it, i) => {
      const id = ids[i];
      if (it && it.id) items[it.id] = normalizeItem(it);
      else if (id) delete items[id];
    });
    set({ items });
  },
  refreshProjects: async () => {
    const list = await FoundryService.Projects();
    const ps: Record<string, FoundryProject> = {};
    for (const p of list ?? []) ps[p.id] = normalizeProject(p);
    set({ projects: ps, projectOrder: sortedProjectIds(ps) });
  },
  refreshSettings: async () => set({ settings: await FoundryService.Settings() }),
  putItem: (it) => set({ items: { ...get().items, [it.id]: normalizeItem(it) } }),
  putProject: (p) => {
    const ps = { ...get().projects, [p.id]: normalizeProject(p) };
    set({ projects: ps, projectOrder: sortedProjectIds(ps) });
  },
  dropItems: (ids) => {
    const items = { ...get().items };
    for (const id of ids) delete items[id];
    set({ items, selected: ids.includes(get().selected) ? "" : get().selected });
  },
  setStatus: (status) => set({ status }),
  putRun: (r) => {
    if (!r.itemId) return;
    const prev = get().lastRun[r.itemId];
    if (prev && prev.startedAt > r.startedAt) return;
    set({ lastRun: { ...get().lastRun, [r.itemId]: r } });
  },
}));

let subscribed = 0;
let unsubs: Array<() => void> = [];

/** Subscribes the store to foundry:* events while at least one caller holds it. Returns the release. */
export function subscribeFoundry(): () => void {
  if (subscribed++ === 0) {
    const s = useFoundry.getState;
    unsubs = [
      on("foundry:items", (e) => {
        if (e.removed?.length) s().dropItems(e.removed);
        if (e.ids?.length) void s().refreshItems(e.ids);
      }),
      // A new repos folder (from anywhere) changes the settings too.
      on("foundry:projects", () => void Promise.all([s().refreshProjects(), s().refreshSettings()])),
      on("foundry:status", (st) => s().setStatus(st)),
      on("foundry:run", (r) => s().putRun(r)),
    ];
  }
  return () => {
    if (--subscribed === 0) {
      for (const u of unsubs) u();
      unsubs = [];
    }
  };
}

// ── selectors (stable: they return store values, never new arrays) ──

export const selectItem = (id: string) => (s: FoundryStore) => s.items[id];
export const selectProject = (id: string) => (s: FoundryStore) => s.projects[id];
