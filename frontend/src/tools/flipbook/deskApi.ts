/** The mounted Desk's controller, so studio-level keys (Esc, Enter, Delete) and the selection bar reach it. */
import type { DeskController } from "./deskController";

let current: DeskController | null = null;
export const setDesk = (c: DeskController | null): void => {
  current = c;
};
export const getDesk = (): DeskController | null => current;
