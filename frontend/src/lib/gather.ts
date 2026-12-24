/**
 * What a person drops or picks, as sounds: folders are gone through to the
 * bottom, and a folder of one song's stems is known as that song from then on
 * (core/arrange/gather).
 */
import { toast } from "@/components";
import { ArrangeService, FilesService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { setSongFolders } from "@/lib/songName";

let asked: Promise<void> | null = null;

/** Reads the known song folders once, before any names are read from paths. */
export function loadSongFolders(): Promise<void> {
  asked ??= Promise.resolve(ArrangeService.SongFolders()).then(
    (dirs) => setSongFolders(dirs ?? []),
    () => {
      asked = null;
    },
  );
  return asked;
}

/** Only a name that ends in a wanted kind is surely a file; the rest is asked about. */
const isFile = (path: string, exts: readonly string[]) => exts.some((e) => path.toLowerCase().endsWith(`.${e.replace(/^\./, "").toLowerCase()}`));

export interface Gathered {
  paths: string[];
  /** How many songs came out of folders (0 = there was no folder). */
  songs: number;
}

/** Expands folders; plain files come back untouched, without a round trip. */
export async function gather(paths: readonly string[], exts: readonly string[]): Promise<Gathered> {
  if (paths.every((p) => isFile(p, exts))) return { paths: [...paths], songs: 0 };
  try {
    const got = await ArrangeService.Gather([...paths], [...exts]);
    setSongFolders(got.folders ?? []);
    const found = got.paths ?? [];
    if (got.walked && !found.length) toast({ title: "No sounds in that folder", tone: "warn" });
    if (got.cut) toast({ title: `That's a lot of sounds. Took the first ${found.length}`, tone: "warn" });
    return { paths: found, songs: got.walked ? got.songs : 0 };
  } catch (e) {
    toast({ title: toAppError(e).message || "Couldn't open that folder", tone: "danger" });
    return { paths: [], songs: 0 };
  }
}

/** Asks for a folder ("" = closed the chooser). */
export async function chooseFolder(title: string): Promise<string> {
  try {
    return await FilesService.PickFolder(title);
  } catch {
    return ""; // closing the chooser is not a mistake
  }
}

/** Files or a folder's sounds, sorted into songs by `songOf`. */
export function bySong(paths: readonly string[], songOf: (path: string) => string): { name: string; paths: string[] }[] {
  const songs = new Map<string, string[]>();
  for (const p of paths) songs.set(songOf(p), [...(songs.get(songOf(p)) ?? []), p]);
  return [...songs].map(([name, list]) => ({ name, paths: list }));
}
