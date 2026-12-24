/**
 * The names a person gives their sounds. A name belongs to the file, so a track
 * renamed in one music tool has that name in all of them, and in exports.
 */
import { create } from "zustand";
import { toast } from "@/components";
import { LabelsService } from "@/lib/api";
import { toAppError } from "@/lib/errors";

const PING = "toolbox.labels";

export const useLabels = create<{ by: Record<string, string> }>(() => ({ by: {} }));
let asked: Promise<void> | null = null;

const take = (m: { [k: string]: string | undefined } | null) => useLabels.setState({ by: Object.fromEntries(Object.entries(m ?? {}).filter((e): e is [string, string] => !!e[1])) });

/** Reads the names once; safe to call from every tool. */
export function loadLabels(): Promise<void> {
  asked ??= Promise.resolve(LabelsService.All()).then(take, () => {
    asked = null;
  });
  return asked;
}

export const labelOf = (path: string, own: string): string => useLabels.getState().by[path] || own;

/** A sound's name, now and whenever it changes. */
export function useLabel(path: string, own: string): string {
  void loadLabels();
  return useLabels((s) => s.by[path]) || own;
}

/** Names a file; "" (or its own name) takes the name off. */
export async function rename(path: string, label: string): Promise<void> {
  try {
    take(await LabelsService.Rename(path, label.trim()));
    localStorage.setItem(PING, String(Date.now()));
  } catch (e) {
    toast({ title: `Couldn't rename it: ${toAppError(e).message}`, tone: "danger" });
  }
}

// another window renamed something
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== PING) return;
    asked = null;
    void loadLabels();
  });
