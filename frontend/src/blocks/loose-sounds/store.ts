/** The loose sounds cut from her songs: one shelf, shared by every music tool. */
import { useEffect } from "react";
import { create } from "zustand";
import { toast } from "@/components";
import { LooseService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { songName } from "@/lib/songName";
import { useJobs } from "@/state/jobs";

export const LOOSE_MODULE = "loose-work";

export interface LooseSound {
  path: string;
  kind: string;
  note: string;
  ms: number;
}

export interface LooseSet {
  source: string;
  song: string;
  role: string;
  sounds: LooseSound[];
}

export const useLoose = create<{ on: boolean; folder: string; sets: LooseSet[] }>(() => ({ on: true, folder: "", sets: [] }));

/** The kinds in the order they are shown. */
export const KINDS: readonly { id: string; label: string }[] = [
  { id: "kick", label: "Kicks" },
  { id: "snare", label: "Snares" },
  { id: "clap", label: "Claps" },
  { id: "hat", label: "Hats" },
  { id: "open-hat", label: "Open hats" },
  { id: "perc", label: "Percussion" },
  { id: "loop", label: "Loops" },
  { id: "bass", label: "Bass notes" },
  { id: "stab", label: "Stabs" },
  { id: "chord", label: "Chords" },
  { id: "texture", label: "Textures" },
  { id: "word", label: "Words" },
  { id: "shout", label: "Shouts" },
  { id: "ad-lib", label: "Ad-libs" },
  { id: "breath", label: "Breaths" },
];

/** A file inside the Library's loose sounds. */
export const isLoose = (path: string): boolean => /[\\/]Loose sounds[\\/]/.test(path);

export async function loadLoose(): Promise<void> {
  try {
    const got = await LooseService.Shelf();
    useLoose.setState({
      on: got.on,
      folder: got.folder,
      sets: (got.sets ?? []).map((x) => ({ source: x.source, song: x.song, role: x.role, sounds: (x.sounds ?? []).map((y) => ({ path: y.path, kind: y.kind, note: y.note, ms: y.ms })) })),
    });
  } catch {
    // the shelf stays as it was; the next job or visit asks again
  }
}

/** Queues cutting; does nothing for files already cut, or when grabbing is off. */
export async function grabLoose(files: { path: string; role?: string; song?: string }[], more = false): Promise<void> {
  if (!files.length) return;
  try {
    const jobs = await LooseService.Grab(
      files.map((f) => ({ path: f.path, role: (f.role ?? "") as never, song: f.song || songName(f.path).title })),
      more,
    );
    for (const j of jobs ?? []) useJobs.getState().upsert(j);
    if (more && !jobs?.length) toast({ title: "Nothing to cut there" });
  } catch (e) {
    toast({ title: `Couldn't cut loose sounds: ${toAppError(e).message}`, tone: "warn" });
  }
}

export async function throwOut(path: string): Promise<void> {
  try {
    await LooseService.ThrowOut(path);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
  await loadLoose();
}

export async function setGrabbing(on: boolean): Promise<void> {
  useLoose.setState({ on });
  await Promise.resolve(LooseService.SetOn(on)).catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
}

/** "" or how far the cutting is, as one string that changes when the shelf may have. */
const progressOf = (s: ReturnType<typeof useJobs.getState>): string =>
  Object.values(s.byId)
    .filter((j) => j.moduleId === LOOSE_MODULE)
    .map((j) => `${j.status}:${Math.round(j.progress * 100)}`)
    .join(" ");

/** Keeps the shelf fresh while it is shown; says whether something is being cut. */
export function useLooseShelf(): boolean {
  const state = useJobs(progressOf);
  useEffect(() => void loadLoose(), [state]);
  return /queued|running/.test(state);
}
