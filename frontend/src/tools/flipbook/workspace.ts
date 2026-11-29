/**
 * Flipbook as a workspace (Phase 11 pattern, Phase 22 SPEC §4.3): the Stage
 * can pop out into its own window (part `flipbook.stage`) as a read-only
 * mirror. F4 adds the real Stage and any panels; the bridge mirrors the open
 * document and where playback is, and a replica never saves.
 */
import { defineWorkspace } from "@/workspace";
import { StagePreview } from "./StagePreview";
import { BRIDGED_ACTIONS, MODULE_ID, pickFlipbookValues, useFlipbook, type FlipbookBridgeValues, type FlipbookState } from "./store";

export function applyFlipbookValues(store: { setState(p: Partial<FlipbookState>): void }, v: Partial<FlipbookBridgeValues>): void {
  const patch: Partial<FlipbookState> = { ...v };
  if (Object.keys(patch).length) store.setState(patch);
}

export const flipbookWorkspace = defineWorkspace<FlipbookState, FlipbookBridgeValues>({
  moduleId: MODULE_ID,
  store: useFlipbook,
  bridge: { pick: pickFlipbookValues, apply: applyFlipbookValues, actions: BRIDGED_ACTIONS },
  isOpen: (s) => s.doc !== null,
  panels: [],
  preview: { name: "stage", title: "Stage", icon: "book-open", tip: "The Stage in its own window: put it on a second screen", component: StagePreview, width: 960, height: 600, mirror: true },
});
