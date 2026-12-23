/**
 * What is on the stage the first time: nothing to set up. The last jam opens by
 * itself (the store does that); otherwise stems from the Library, otherwise
 * loops computed here and filed once so that takes made with them can be
 * rendered again.
 */
import { builtin, LOOPS, loopPath, RATE } from "@/blocks/loops";
import { CabinetService, LibraryService, LibrarySort } from "@/lib/api";
import { AUDIO_EXTS, jamBoard, useJam } from "../store";

const STEM = /(^|[^a-z])(drums?|beat|bass|808|vocals?|voice|vox|other|music|inst(rumental)?)([^a-z]|$)/i;
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const folder = (p: string) => p.slice(0, p.length - fileName(p).length);

/** The newest set of stems in the Library (files named as parts, in one folder), else the three newest sounds. */
export function pickStems(paths: string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const p of paths) if (STEM.test(fileName(p))) groups.set(folder(p), [...(groups.get(folder(p)) ?? []), p]);
  const set = [...groups.values()].find((g) => g.length >= 2);
  return set ? set.slice(0, 4) : paths.slice(0, 3);
}

/** Audio files in the Library that are still there, newest first. */
async function library(search: string): Promise<string[]> {
  const page = await LibraryService.Query({ moduleId: "", search, kinds: [], exts: AUDIO_EXTS, since: 0, until: 0, sort: LibrarySort.SortNewest, folder: "", limit: 200, cursor: "" });
  return (page.items ?? []).filter((o) => !o.missing).map((o) => o.path);
}

// the stage's own loops come from builtInLoops, all four of them
const fromLibrary = async () => pickStems((await library("")).filter((p) => !fileName(p).startsWith("Jam loop ")));

function base64(data: Float32Array): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Writes one loop into the Library and says where it went. */
async function file(loop: (typeof LOOPS)[number], name: string): Promise<string> {
  const sound = builtin(loopPath(loop.id))!;
  const id = await CabinetService.RecordStart(RATE);
  const size = 64_000;
  for (let from = 0; from < sound.L.length; from += size) {
    const n = Math.min(size, sound.L.length - from);
    const piece = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      piece[i * 2] = sound.L[from + i]!;
      piece[i * 2 + 1] = sound.R[from + i]!;
    }
    await CabinetService.RecordChunk(id, base64(piece));
  }
  return (await CabinetService.RecordStop(id, name)).path;
}

/** The built-in loops as files (made once, then found again in the Library). All four at once: the stage is waiting. */
export async function builtInLoops(): Promise<string[]> {
  const had = await library("Jam loop ");
  return Promise.all(
    LOOPS.map((loop) => {
      const name = `Jam loop ${loop.label.toLowerCase()}`;
      return had.find((p) => fileName(p).startsWith(`${name} `)) ?? file(loop, name);
    }),
  );
}

let opening: Promise<void> | null = null;

/** Fills an empty stage. Safe to call again while it is at work. */
export function fillStage(): Promise<void> {
  opening ??= (async () => {
    await jamBoard().start();
    if (useJam.getState().channels.length) return;
    let paths: string[] = [];
    try {
      paths = await fromLibrary();
    } catch {
      // no Library to read from: the built-in loops will do
    }
    if (!paths.length) paths = await builtInLoops();
    if (!useJam.getState().channels.length) await jamBoard().addFiles(paths);
  })().finally(() => (opening = null));
  return opening;
}
