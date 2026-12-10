/**
 * What the chamber's buttons and the keyboard do to an item. One place, so "A" and the Approve button can't
 * drift apart. Each function toasts its own failure.
 */
import { toast } from "@/components/toast";
import { toAppError } from "@/lib/errors";
import { FoundryService, FoundryStage, type FoundryItem, type FoundryProject } from "@/lib/api";
import { useFoundry, isTerminal } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { SEND_BACK_EVENT } from "./keys";

export const hasDeploy = (p: FoundryProject | undefined) => !!p && (p.deployCmd?.length ?? 0) > 0;

export function canPause(stage: FoundryStage): boolean {
  return !isTerminal(stage) && stage !== FoundryStage.StagePaused;
}

export function pauseOrResume(item: FoundryItem): Promise<void | undefined> | undefined {
  if (item.stage === FoundryStage.StagePaused) return act("Couldn't resume the item", () => FoundryService.Resume(item.id));
  if (canPause(item.stage)) return act("Couldn't pause the item", () => FoundryService.Pause(item.id));
  return undefined;
}

/** A on a gate: approve the spec, approve the check, or (ready) deploy with a confirm / mark done. */
export function approveGate(item: FoundryItem, project: FoundryProject | undefined): void {
  switch (item.stage) {
    case FoundryStage.StageSpecReview:
      void act("Couldn't approve the spec", () => FoundryService.ApproveSpec(item.id, item.specVersion));
      return;
    case FoundryStage.StageYourCheck:
      void act("Couldn't approve the check", () => FoundryService.ApproveCheck(item.id));
      return;
    case FoundryStage.StageReady:
      if (hasDeploy(project)) useFoundryView.getState().setDeployAsk(item.id);
      else void act("Couldn't mark the item done", () => FoundryService.MarkDone(item.id));
      return;
    default:
  }
}

/** S: open the tab that holds the note box and ask it to focus the box. */
export function sendBack(item: FoundryItem): void {
  const tab = item.stage === FoundryStage.StageYourCheck ? "checks" : "spec";
  if (item.stage !== FoundryStage.StageSpecReview && item.stage !== FoundryStage.StageYourCheck) return;
  useFoundry.getState().select(item.id, tab);
  useFoundryView.getState().setChamberOpen(true);
  // The tab may mount just now: ask after it had a chance to.
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(SEND_BACK_EVENT, { detail: { id: item.id } })), 0);
}

/** T: the terminal tab (F7's tab offers Take the wheel). */
export function takeTheWheel(item: FoundryItem): void {
  useFoundry.getState().select(item.id, "terminal");
  useFoundryView.getState().setChamberOpen(true);
}

/** Deploy one ready item; when the project is still settling the "Deploy anyway" question opens instead. */
export async function deployItem(id: string, anyway: boolean): Promise<void> {
  try {
    await FoundryService.Deploy([id], anyway);
  } catch (e) {
    const err = toAppError(e);
    if (!anyway && SETTLING.test(err.message)) {
      useFoundryView.getState().setAnywayAsk(id);
      return;
    }
    toast({ tone: "danger", title: "Couldn't deploy", description: err.hint ? `${err.message} ${err.hint}` : err.message, duration: 8000 });
  }
}

/** The engine's wording for "other items are still working here" (the Deploy call refuses until they reach a checkpoint). */
export const SETTLING = /settl|still (running|working)|uncommitted|checkpoint/i;
