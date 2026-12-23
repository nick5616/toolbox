/**
 * Deleting a take with a way back: it leaves the list at once and the disk a
 * few seconds later, unless it is taken back.
 */
import { create } from "zustand";
import { toast } from "@/components";
import { JamService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJam } from "../store";

export const UNDO_MS = 8000;
export const useGone = create<{ ids: string[] }>(() => ({ ids: [] }));
const timers = new Map<string, number>();

async function really(id: string): Promise<void> {
  window.clearTimeout(timers.get(id));
  if (!timers.delete(id)) return;
  try {
    await JamService.DeleteSession(id);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
  useGone.setState((g) => ({ ids: g.ids.filter((x) => x !== id) }));
  useJam.setState((j) => ({ stamp: j.stamp + 1, last: j.last?.id === id ? null : j.last }));
}

export function restore(id: string): void {
  window.clearTimeout(timers.get(id));
  timers.delete(id);
  useGone.setState((g) => ({ ids: g.ids.filter((x) => x !== id) }));
}

export function discard(id: string, name: string): void {
  useGone.setState((g) => ({ ids: [...g.ids, id] }));
  timers.set(id, window.setTimeout(() => void really(id), UNDO_MS));
  toast({ title: `${name} deleted`, action: { label: "Undo", onClick: () => restore(id) } });
}

/** The window is closing: what was deleted stays deleted. */
if (typeof window !== "undefined") window.addEventListener("pagehide", () => [...timers.keys()].forEach((id) => void really(id)));
