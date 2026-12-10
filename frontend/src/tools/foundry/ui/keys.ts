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

let pendingSendBack = "";
let pendingWheel = "";

/** Asks the item's terminal tab to take the wheel once it is on screen (the chamber's button, T). */
export function askTakeWheel(id: string): void {
  pendingWheel = id;
  window.dispatchEvent(new CustomEvent(WHEEL_EVENT, { detail: { id } }));
}

/** The DOM event a mounted terminal tab listens to for "Take the wheel". */
export const WHEEL_EVENT = "foundry:wheel";

/** True once for a pending "Take the wheel" on this item. */
export function takePendingWheel(id: string): boolean {
  if (!pendingWheel || pendingWheel !== id) return false;
  pendingWheel = "";
  return true;
}

/** Asks the item's spec/check tab to focus its note box: now if it is mounted, else when it next renders. */
export function askSendBack(id: string): void {
  pendingSendBack = id;
  window.dispatchEvent(new CustomEvent(SEND_BACK_EVENT, { detail: { id } }));
}

/** True once for a pending "S" on this item (the tab mounted or loaded after the key). */
export function takeSendBack(id: string): boolean {
  if (!pendingSendBack || pendingSendBack !== id) return false;
  pendingSendBack = "";
  return true;
}

/** True while a modal dialog is open (letter keys then belong to the dialog). */
export function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/** Keys that activate a focused control must not also act on the queue. */
export function onControl(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("button, a, select, summary, [role=tab], [role=menuitem], [role=switch], [role=radio]") !== null;
}
