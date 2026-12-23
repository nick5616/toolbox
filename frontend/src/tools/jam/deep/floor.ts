/** Which instruments stand on the stage (remembered for each stage). */
import { create } from "zustand";
import { control } from "../controls";
import { usePlaced } from "../stage/Deep";
import { jamBoard, useJam } from "../store";
import { instrument } from "./instruments";

export interface Placed {
  id: string;
  /** Waiting at the back as a chip; it keeps working. */
  back: boolean;
  plain: boolean;
}

interface FloorState {
  items: Placed[];
  /** One instrument given the whole floor. */
  big: string;
}

export const useFloor = create<FloorState>(() => ({ items: [], big: "" }));

const key = (project: string) => `jam.deep.${project || "new"}`;
const keep = (items: Placed[]) => {
  useFloor.setState({ items });
  window.localStorage.setItem(key(useJam.getState().projectId), JSON.stringify(items));
};

export function restore(project: string): void {
  let items: Placed[] = [];
  try {
    items = (JSON.parse(window.localStorage.getItem(key(project)) ?? "[]") as Placed[]).filter((p) => instrument(p.id));
  } catch {
    // nothing was standing
  }
  useFloor.setState({ items, big: "" });
}

/** Puts one on the stage (or brings it forward), and asks the shelf to get out of the way. */
export function drop(id: string): void {
  const items = useFloor.getState().items;
  keep(items.some((p) => p.id === id) ? items.map((p) => (p.id === id ? { ...p, back: false } : p)) : [...items, { id, back: false, plain: false }]);
  useFloor.setState({ big: "" });
  // The stage folds the tray away when something on it is opened.
  usePlaced.setState({ open: `deep:${id}:${Date.now()}` });
}

export function change(id: string, patch: Partial<Placed>): void {
  keep(useFloor.getState().items.map((p) => (p.id === id ? { ...p, ...patch } : p)));
}

/** Off the stage: everything it was doing goes back to rest, as moves like any other. */
export function putAway(id: string): void {
  const inst = instrument(id);
  const board = jamBoard();
  for (const c of inst?.plain ?? []) {
    const def = control(c);
    if (!def || def.kind === "jump") continue;
    const rest = board.rest("master", c);
    if (Math.abs(board.held("master", c) - rest) > 1e-9) board.set("master", c, rest, { at: null });
  }
  keep(useFloor.getState().items.filter((p) => p.id !== id));
  if (useFloor.getState().big === id) useFloor.setState({ big: "" });
}
