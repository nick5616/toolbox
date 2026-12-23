/**
 * What is on the stage the first time: nothing to set up. The last jam opens by
 * itself (the store does that); otherwise stems from the Library, otherwise
 * loops computed here and filed once so that takes made with them can be
 * rendered again.
 */
import { builtin, LOOPS, loopPath, RATE } from "@/blocks/loops";
import { CabinetService, LibraryService, LibrarySort } from "@/lib/api";
import { AUDIO_EXTS, jamBoard, urlFor, useJam } from "../store";

const STEM = /(^|[^a-z])(drums?|beat|bass|808|vocals?|voice|vox|other|music|inst(rumental)?)([^a-z]|$)/i;
const KEPT = "jam.loops";
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const folder = (p: string) => p.slice(0, p.length - fileName(p).length);

/** The newest set of stems in the Library (files named as parts, in one folder), else the three newest sounds. */
export function pickStems(paths: string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const p of paths) if (STEM.test(fileName(p))) groups.set(folder(p), [...(groups.get(folder(p)) ?? []), p]);
  const set = [...groups.values()].find((g) => g.length >= 2);
  return set ? set.slice(0, 4) : paths.slice(0, 3);
}

async function fromLibrary(): Promise<string[]> {
  const page = await LibraryService.Query({ moduleId: "", search: "", kinds: [], exts: AUDIO_EXTS, since: 0, until: 0, sort: LibrarySort.SortNewest, folder: "", limit: 200, cursor: "" });
  // the stage's own loops come from builtInLoops, all four of them
  return pickStems((page.items ?? []).filter((o) => !o.missing && !fileName(o.path).startsWith("Jam loop ")).map((o) => o.path));
}

function base64(data: Float32Array): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function there(path: string): Promise<boolean> {
  try {
    const r = await fetch(await urlFor(path), { headers: { Range: "bytes=0-3" } });
    return r.ok;
  } catch {
    return false;
  }
}

/** The built-in loops as files (made once, then found again). */
export async function builtInLoops(): Promise<string[]> {
  const had = JSON.parse(window.localStorage.getItem(KEPT) ?? "[]") as string[];
  if (had.length === LOOPS.length && (await Promise.all(had.map(there))).every(Boolean)) return had;
  const out: string[] = [];
  for (const loop of LOOPS) {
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
    out.push((await CabinetService.RecordStop(id, `Jam loop ${loop.label.toLowerCase()}`)).path);
  }
  window.localStorage.setItem(KEPT, JSON.stringify(out));
  return out;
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
