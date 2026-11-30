/**
 * Picks as a workspace (Phase 11 pattern, Phase 23 SPEC §1.3): the Sets,
 * Picks, Notes and Export panels open in click-ins or their own windows; the
 * stage (loupe, compare, narrow, grid) can pop out as a read-only mirror. The
 * window with the tool hosts the store; part windows hold replicas whose listed
 * actions run on the host. Export is inline-only (it submits a job).
 */
import { defineWorkspace } from "@/workspace";
import { ExportPanel, NotesPanel, PicksListPanel, RankingPanel, SetsPanel } from "./panels";
import { StageSwitch } from "./StageSwitch";
import { BRIDGED_ACTIONS, MODULE_ID, pickPicksValues, usePicks, type PicksBridgeValues, type PicksState } from "./store";

export function applyPicksValues(store: { setState(p: Partial<PicksState>): void }, v: Partial<PicksBridgeValues>): void {
  const patch: Partial<PicksState> = { ...v };
  if (Object.keys(patch).length) store.setState(patch);
}

export const picksWorkspace = defineWorkspace<PicksState, PicksBridgeValues>({
  moduleId: MODULE_ID,
  store: usePicks,
  bridge: { pick: pickPicksValues, apply: applyPicksValues, actions: BRIDGED_ACTIONS },
  isOpen: (s) => s.doc !== null,
  panels: [
    { id: "sets", title: "Sets", icon: "layout-grid", tip: "The setups of the shoot: open the first undecided picture of one", component: SetsPanel, drawerWidth: 360, width: 360, height: 640 },
    { id: "picks", title: "Picks", icon: "list-checks", tip: "What you've picked, with your notes", component: PicksListPanel, drawerWidth: 360, width: 360, height: 640 },
    { id: "ranking", title: "Ranking", icon: "list-ordered", tip: 'Rank every picture by "This or this?" and pick the top of it', component: RankingPanel, drawerWidth: 360, width: 360, height: 640 },
    { id: "notes", title: "Notes", icon: "pencil", tip: "A note for the photographer and how many edits the package includes", component: NotesPanel, drawerWidth: 340, width: 340, height: 420 },
    { id: "export", title: "Export", icon: "send", tip: "Send the list, a picks sheet PDF and copies of the pictures to the photographer", component: ExportPanel, drawerWidth: 380, poppable: false },
  ],
  preview: { title: "Pictures", icon: "images", tip: "The loupe in its own window", component: StageSwitch, width: 960, height: 640, mirror: true },
});
