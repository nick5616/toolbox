/**
 * Foundry's keyboard (SPEC §8.4) and palette commands. Letters act on the selected item and never fire while a
 * dialog is open, a control has focus (Enter must still press a focused button) or text is being typed.
 */
import { FoundryService, FoundryStage, type FoundryItem } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useShortcut } from "@/lib/shortcuts";
import { toast } from "@/components/toast";
import { useFoundry, needsYou } from "@/foundry/state";
import { priorityForMove } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { approveGate, canPause, pauseOrResume, sendBack, takeTheWheel } from "./itemActions";
import { KEYS, TAB_KEYS, dialogOpen, onControl } from "./keys";
import type { QueueModel } from "./useQueueModel";

function selectedItem(): FoundryItem | undefined {
  const s = useFoundry.getState();
  return s.items[s.selected];
}

/** Opens what needs you: clears the filters and selects the oldest-first needs-you item. */
export function openNeedsYou(model: Pick<QueueModel, "groups">): void {
  const first = model.groups.needs[0] ?? Object.values(useFoundry.getState().items).find((i) => needsYou(i.stage));
  const st = useFoundry.getState();
  st.setScreen("forge");
  st.setProjectFilter("");
  st.setStageFilter("");
  st.setSearch("");
  useFoundryView.getState().setFamilyFilter("");
  if (!first) {
    toast({ title: "Nothing needs you right now", duration: 2500 });
    return;
  }
  st.select(first.id, first.stage === FoundryStage.StageYourCheck ? "checks" : first.stage === FoundryStage.StageSpecReview ? "spec" : undefined);
  useFoundryView.getState().setChamberOpen(true);
}

export function useFoundryKeys({ model, forge, overlay }: { model: QueueModel; forge: boolean; overlay: boolean }): void {
  const status = useFoundry((s) => s.status);
  const hasSelected = useFoundry((s) => !!s.items[s.selected]);
  const keyOpts = { when: forge, preventDefault: false } as const;
  /** Runs `fn` for a key press that isn't aimed at a control or dialog. */
  const act1 = (e: KeyboardEvent, fn: (item: FoundryItem) => void) => {
    if (dialogOpen() || onControl(e.target)) return;
    const it = selectedItem();
    if (!it) return;
    e.preventDefault();
    fn(it);
  };
  const walk = (e: KeyboardEvent, delta: number) => {
    if (dialogOpen() || onControl(e.target) || model.flat.length === 0) return;
    e.preventDefault();
    const cur = model.flat.findIndex((i) => i.id === useFoundry.getState().selected);
    const next = model.flat[Math.max(0, Math.min(model.flat.length - 1, cur < 0 ? (delta > 0 ? 0 : model.flat.length - 1) : cur + delta))];
    if (next) useFoundry.getState().select(next.id);
  };
  const reorder = (e: KeyboardEvent, delta: number) => {
    if (dialogOpen()) return;
    const it = selectedItem();
    if (!it || it.stage !== FoundryStage.StageQueued) return;
    e.preventDefault();
    const q = model.groups.queued;
    const i = q.findIndex((x) => x.id === it.id);
    const to = i + delta;
    if (to < 0 || to >= q.length) return;
    const p = priorityForMove(q, it.id, to);
    if (p !== null) void act("Couldn't move the item", () => FoundryService.SetPriority(it.id, p));
  };

  useShortcut(KEYS.inscribe, () => useFoundryView.getState().openInscribe(), { when: forge, allowInInputs: true });
  useShortcut(KEYS.next, (e) => walk(e, 1), keyOpts);
  useShortcut(KEYS.prev, (e) => walk(e, -1), keyOpts);
  useShortcut(
    KEYS.open,
    (e) =>
      act1(e, () => {
        useFoundryView.getState().setChamberOpen(true);
        // Move focus into the chamber (on its open tab) once it is on screen.
        requestAnimationFrame(() => document.getElementById(`fd-tab-${useFoundry.getState().tab}`)?.focus());
      }),
    keyOpts,
  );
  useShortcut(KEYS.approve, (e) => act1(e, (it) => approveGate(it, useFoundry.getState().projects[it.projectId])), keyOpts);
  useShortcut(KEYS.sendBack, (e) => act1(e, sendBack), keyOpts);
  useShortcut(KEYS.pause, (e) => act1(e, (it) => void pauseOrResume(it)), keyOpts);
  useShortcut(KEYS.wheel, (e) => act1(e, takeTheWheel), keyOpts);
  useShortcut(KEYS.moveUp, (e) => reorder(e, -1), keyOpts);
  useShortcut(KEYS.moveDown, (e) => reorder(e, 1), keyOpts);
  useShortcut(
    KEYS.pauseFactory,
    (e) => {
      if (dialogOpen() || onControl(e.target)) return;
      e.preventDefault();
      void act("Couldn't change the factory", () => FoundryService.PauseFactory(!useFoundry.getState().status.paused));
    },
    keyOpts,
  );
  useShortcut(
    Object.keys(TAB_KEYS),
    (e) =>
      act1(e, () => {
        const tab = TAB_KEYS[e.key];
        if (tab) useFoundry.getState().select(useFoundry.getState().selected, tab);
        useFoundryView.getState().setChamberOpen(true);
      }),
    keyOpts,
  );
  useShortcut(KEYS.close, () => useFoundryView.getState().setChamberOpen(false), { when: forge && overlay && hasSelected, allowInInputs: true, preventDefault: false });

  const sel = hasSelected;
  const needItem = (fn: (it: FoundryItem) => void) => () => {
    const it = selectedItem();
    if (it) fn(it);
  };
  useCommands(
    [
      { id: "foundry.inscribe", title: "Foundry: Inscribe a feature…", section: "Actions", shortcut: KEYS.inscribe, icon: "plus", run: () => useFoundryView.getState().openInscribe() },
      { id: "foundry.needs", title: "Foundry: Open Needs you", section: "Actions", icon: "circle-alert", run: () => openNeedsYou(model) },
      { id: "foundry.pauseFactory", title: status.paused ? "Foundry: Resume factory" : "Foundry: Pause factory", section: "Actions", shortcut: KEYS.pauseFactory, icon: status.paused ? "play" : "pause", run: () => void act("Couldn't change the factory", () => FoundryService.PauseFactory(!useFoundry.getState().status.paused)) },
      { id: "foundry.rescan", title: "Foundry: Rescan repos", section: "Actions", icon: "refresh-cw", run: () => void act("Couldn't rescan", () => FoundryService.Rescan("")) },
      { id: "foundry.ledger", title: "Foundry: Open Ledger", section: "Actions", icon: "chart-column", run: () => useFoundry.getState().setScreen("ledger") },
      { id: "foundry.scout", title: "Foundry: Run Scout", section: "Actions", icon: "radio", run: () => void act("Couldn't start Scout", () => FoundryService.StartScout()) },
      { id: "foundry.next", title: "Foundry: Next item", section: "Actions", shortcut: KEYS.next, icon: "chevron-down", enabled: () => model.flat.length > 0, run: () => walk(new KeyboardEvent("keydown"), 1) },
      { id: "foundry.prev", title: "Foundry: Previous item", section: "Actions", shortcut: KEYS.prev, icon: "chevron-up", enabled: () => model.flat.length > 0, run: () => walk(new KeyboardEvent("keydown"), -1) },
      { id: "foundry.approve", title: "Foundry: Approve at the gate", section: "Actions", shortcut: KEYS.approve, icon: "check", enabled: () => sel, run: needItem((it) => approveGate(it, useFoundry.getState().projects[it.projectId])) },
      { id: "foundry.sendBack", title: "Foundry: Send back with a note", section: "Actions", shortcut: KEYS.sendBack, icon: "undo-2", enabled: () => sel, run: needItem(sendBack) },
      { id: "foundry.pauseItem", title: "Foundry: Pause or resume the item", section: "Actions", shortcut: KEYS.pause, icon: "pause", enabled: () => sel && (canPause(selectedItem()?.stage ?? FoundryStage.StageDone) || selectedItem()?.stage === FoundryStage.StagePaused), run: needItem((it) => void pauseOrResume(it)) },
      { id: "foundry.wheel", title: "Foundry: Take the wheel", section: "Actions", shortcut: KEYS.wheel, icon: "square-terminal", enabled: () => sel, run: needItem(takeTheWheel) },
    ],
    [status.paused, sel, model.flat.length],
  );
}
