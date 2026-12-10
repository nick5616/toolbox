/**
 * Foundry's view-only state (Phase 26 F5): what the layout is showing, not what the factory is doing (that is
 * `state.ts`). Sheets, folds, the family filter and the last project an item was inscribed into.
 */
import { create } from "zustand";
import type { StageFamily } from "./state";

const LAST_PROJECT_KEY = "foundry.lastProject";

function readLast(): string {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY) ?? "";
  } catch {
    return "";
  }
}

export interface InscribeRequest {
  open: boolean;
  /** Pre-filled request items (files dropped on the queue): one item each. */
  preset: string[];
  /** Pre-filled request text. */
  text: string;
}

export interface FoundryViewStore {
  familyFilter: StageFamily | "";
  /** At narrow widths the chamber overlays the queue only while this is on. */
  chamberOpen: boolean;
  inscribe: InscribeRequest;
  /** The project whose arm sheet / project sheet is open ("" = none). */
  armId: string;
  projectId: string;
  todayOpen: boolean;
  earlierOpen: boolean;
  lastProject: string;
  /** Item IDs with an open dialog: confirm Deploy, Deploy anyway, Abandon. */
  deployAsk: string;
  anywayAsk: string;
  abandonId: string;
  /** The last project shell opened from a project sheet (its PTY id), for a terminal view to attach to. */
  shell: { projectId: string; ptyId: string } | null;

  setFamilyFilter: (f: StageFamily | "") => void;
  setChamberOpen: (v: boolean) => void;
  openInscribe: (o?: Partial<Omit<InscribeRequest, "open">>) => void;
  closeInscribe: () => void;
  setArmId: (id: string) => void;
  setProjectId: (id: string) => void;
  setTodayOpen: (v: boolean) => void;
  setEarlierOpen: (v: boolean) => void;
  setLastProject: (id: string) => void;
  setDeployAsk: (id: string) => void;
  setAnywayAsk: (id: string) => void;
  setAbandonId: (id: string) => void;
  setShell: (s: { projectId: string; ptyId: string } | null) => void;
}

export const useFoundryView = create<FoundryViewStore>((set) => ({
  familyFilter: "",
  chamberOpen: false,
  inscribe: { open: false, preset: [], text: "" },
  armId: "",
  projectId: "",
  todayOpen: false,
  earlierOpen: false,
  lastProject: readLast(),
  deployAsk: "",
  anywayAsk: "",
  abandonId: "",
  shell: null,

  setFamilyFilter: (familyFilter) => set({ familyFilter }),
  setChamberOpen: (chamberOpen) => set({ chamberOpen }),
  openInscribe: (o) => set({ inscribe: { open: true, preset: o?.preset ?? [], text: o?.text ?? "" } }),
  closeInscribe: () => set({ inscribe: { open: false, preset: [], text: "" } }),
  setArmId: (armId) => set({ armId }),
  setProjectId: (projectId) => set({ projectId }),
  setTodayOpen: (todayOpen) => set({ todayOpen }),
  setEarlierOpen: (earlierOpen) => set({ earlierOpen }),
  setDeployAsk: (deployAsk) => set({ deployAsk }),
  setAnywayAsk: (anywayAsk) => set({ anywayAsk }),
  setAbandonId: (abandonId) => set({ abandonId }),
  setShell: (shell) => set({ shell }),
  setLastProject: (lastProject) => {
    try {
      localStorage.setItem(LAST_PROJECT_KEY, lastProject);
    } catch {
      /* no storage: it is only a convenience */
    }
    set({ lastProject });
  },
}));
