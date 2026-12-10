/** Foundry's keyboard map (SPEC §8.4). The combos are bound in FoundryView; the same table feeds the palette hints. */
import type { ChamberTab } from "@/foundry/state";

export const KEYS = {
  inscribe: "Mod+N",
  next: "j",
  prev: "k",
  open: "Enter",
  approve: "a",
  sendBack: "s",
  pause: "p",
  wheel: "t",
  pauseFactory: ".",
  moveUp: "Alt+ArrowUp",
  moveDown: "Alt+ArrowDown",
  close: "Escape",
} as const;

/** Keys 1 to 5 select the chamber's tabs. */
export const TAB_KEYS: Record<string, ChamberTab> = { "1": "spec", "2": "terminal", "3": "checks", "4": "changes", "5": "runs" };

/** The DOM event the spec and check tabs listen to: "S" asks them to focus their note box. */
export const SEND_BACK_EVENT = "foundry:sendback";

/** True while a modal dialog is open (letter keys then belong to the dialog). */
export function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/** Keys that activate a focused control must not also act on the queue. */
export function onControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("button, a, select, summary, [role=tab], [role=menuitem], [role=switch], [role=radio]") !== null;
}
