/**
 * What Glam does through services: adding photos, saved looks and look files, Mix rolls, exports and what the
 * tool remembers. Only the window that hosts the tool runs these.
 */
import { pickFromLibrary } from "@/blocks/library-picker";
import { toast } from "@/components";
import { mixLook } from "@/glam/mix";
import { parseLook } from "@/glam/validate";
import type { GlamLook } from "@/glam/types";
import { FilesService, GlamService, SettingsService, type GlamOptions, JobStatus, type GlamSavedLook, type Job } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { announceWhenDone, useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import { acceptsPath } from "../_kit/accepts";
import { submitJobs } from "../_kit/enqueue";
import { effectiveOf, newMineId } from "./doc";
import { saveOptions, type Format } from "./exports";
import { FALLBACK_EXTS, MODULE_ID, baseName, lookById, useGlam, type MineLook, type RailId } from "./store";

const st = () => useGlam.getState();

export const photoExts = (): string[] => useModules.getState().byId[MODULE_ID]?.accepts.extensions ?? FALLBACK_EXTS;

// ---- adding photos ----

/** Adds photos (unsupported and missing files are skipped, with a note); the first one added is shown. */
export async function addPaths(paths: string[]): Promise<void> {
  const exts = photoExts();
  const ok = paths.filter((p) => acceptsPath(exts, p));
  const skipped = paths.length - ok.length;
  if (skipped > 0) toast({ title: `Skipped ${skipped} ${skipped === 1 ? "file" : "files"} Glam can't read`, tone: "warn" });
  if (ok.length === 0) return;
  try {
    const infos = (await FilesService.Stat(ok)) ?? [];
    const good = infos.filter((i) => i.exists && !i.isDir).map((i) => i.path);
    if (good.length > 0) st().addPhotos(good);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

export async function pickFiles(): Promise<void> {
  try {
    await addPaths((await FilesService.PickWith("Choose photos", photoExts(), true)) ?? []);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

export async function pickLibraryFiles(): Promise<void> {
  await addPaths(await pickFromLibrary({ exts: photoExts(), multiple: true, have: st().photos }));
}

// ---- saved looks (Mine) ----

function parseMine(l: GlamSavedLook): MineLook | null {
  const c = parseLook(l.lookJson);
  if (!c.ok) return null;
  return { id: l.id, name: l.name, look: { ...c.look, id: l.id, name: l.name, collection: "mine" }, createdMs: l.createdMs };
}

export async function loadMine(): Promise<void> {
  try {
    const list = (await GlamService.Looks()) ?? [];
    st().setMine(list.map(parseMine).filter((m): m is MineLook => m !== null));
  } catch {
    // Mine stays empty; the carousel says so.
  }
}

/** Saves the photo's current look as one of Mine (a taken name is replaced). */
export async function saveAsMine(name: string): Promise<boolean> {
  const { selected, docs } = st();
  const doc = docs[selected];
  const e = doc ? effectiveOf(doc) : null;
  if (!e) return false;
  const look: GlamLook = { ...e.look, id: newMineId(), name: name.trim().slice(0, 40), collection: "mine" };
  try {
    const saved = await GlamService.SaveLook({ id: look.id, name: look.name, lookJson: JSON.stringify(look), createdMs: 0 });
    await loadMine();
    toast({ title: `Saved “${saved.name || look.name}” to Mine`, tone: "success" });
    return true;
  } catch (e2) {
    const err = toAppError(e2);
    toast({ title: err.message, description: err.hint, tone: "danger" });
    return false;
  }
}

export async function deleteMine(id: string): Promise<void> {
  try {
    await GlamService.DeleteLook(id);
    st().setMine(st().mine.filter((m) => m.id !== id));
    if (st().favourites.includes(id)) st().toggleFavourite(id);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

export async function importLooks(): Promise<void> {
  try {
    const paths = (await FilesService.PickWith("Choose Glam look files", ["glamlook"], true)) ?? [];
    if (paths.length === 0) return;
    const added = (await GlamService.ImportLooks(paths)) ?? [];
    await loadMine();
    st().setRail("mine");
    toast({ title: added.length === 1 ? "Added 1 look to Mine" : `Added ${added.length} looks to Mine`, tone: "success" });
  } catch (e) {
    const err = toAppError(e);
    toast({ title: err.message, description: err.hint, tone: "danger" });
  }
}

const safeName = (n: string): string => n.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Look";

/** Exports the photo's current look as a `.glamlook` file in a folder the user picks. */
export async function exportLook(): Promise<void> {
  const { selected, docs } = st();
  const doc = docs[selected];
  const e = doc ? effectiveOf(doc) : null;
  if (!e) return;
  try {
    const dir = await FilesService.PickFolder("Where should the look file go?");
    if (!dir) return;
    const sep = dir.includes("\\") ? "\\" : "/";
    const path = `${dir.replace(/[\\/]+$/, "")}${sep}${safeName(e.look.name)}.glamlook`;
    await GlamService.ExportLookJSON(JSON.stringify(e.look), path);
    toast({ title: `Saved ${baseName(path)}`, tone: "success" });
  } catch (err) {
    const a = toAppError(err);
    toast({ title: a.message, description: a.hint, tone: "danger" });
  }
}

// ---- Mix ----

let rollCounter = 0;
/** Rolls the dice: a new mixed look is made, put at the front of Mix and worn by the photo. */
export function rollMix(apply = true): GlamLook {
  const seed = (Date.now() + ++rollCounter * 7919) >>> 0;
  const look = mixLook(seed, { wildness: st().mixWild });
  st().pushMix(look);
  if (apply && st().selected) st().chooseLook(look);
  return look;
}

// ---- favourites ----

/** Favourites a look. A mixed look is first kept in Mine (a favourite must be there next time). */
export async function toggleFavourite(look: GlamLook): Promise<void> {
  if (st().favourites.includes(look.id)) {
    st().toggleFavourite(look.id);
    return;
  }
  if (look.collection === "mine" && !lookById(look.id)) {
    const mine: GlamLook = { ...look, id: newMineId(), collection: "mine" };
    try {
      await GlamService.SaveLook({ id: mine.id, name: mine.name, lookJson: JSON.stringify(mine), createdMs: 0 });
      await loadMine();
      st().toggleFavourite(mine.id);
      return;
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
      return;
    }
  }
  st().toggleFavourite(look.id);
}

// ---- exports ----

/** Submits jobs; the first result shows in the bar when each finishes. */
export async function submit(paths: string[], opts: GlamOptions, label: string, announce = false): Promise<boolean> {
  const r = await submitJobs(() => GlamService.Enqueue(paths, opts), paths, ["photo", "photos"]);
  for (const id of r.jobIds) {
    st().addStarted({ jobId: id, label });
    if (announce) announceWhenDone(id);
  }
  return r.ok;
}

export async function saveSelected(format: Format): Promise<void> {
  const { selected, docs } = st();
  const doc = docs[selected];
  const opts = doc ? saveOptions(doc, format) : null;
  if (!opts) return;
  await submit([selected], opts, "Saved");
}

/** One job per photo, each with that photo's own look; photos without a look are skipped. */
export async function saveAll(format: Format): Promise<void> {
  const { photos, docs } = st();
  let skipped = 0;
  let sent = 0;
  for (const p of photos) {
    const doc = docs[p];
    const opts = doc ? saveOptions(doc, format) : null;
    if (!opts) {
      skipped++;
      continue;
    }
    if (await submit([p], opts, "Saved", true)) sent++;
  }
  if (skipped > 0) toast({ title: `${skipped} ${skipped === 1 ? "photo has" : "photos have"} no look yet, so ${skipped === 1 ? "it was" : "they were"} skipped`, tone: "warn" });
  if (sent === 0 && skipped === 0) toast({ title: "Add a photo first", tone: "warn" });
}

// ---- following the jobs this session started ----

/** The jobs that ended since: the newest finished one with a file becomes the bar's "Last export". */
export function followStarted(jobs: Record<string, Job>): void {
  const { started, last } = st();
  for (const s of started) {
    const j = jobs[s.jobId];
    if (!j || last?.jobId === s.jobId) continue;
    if (j.status !== JobStatus.JobDone) continue;
    const out = (j.outputs ?? [])[0];
    if (!out) continue;
    st().setLast({ path: out.path, outputId: out.id, jobId: s.jobId, label: s.label });
    return;
  }
}

export function startFollowing(): () => void {
  followStarted(useJobs.getState().byId);
  return useJobs.subscribe((s) => followStarted(s.byId));
}

// ---- what the tool remembers ----

interface Remembered {
  favourites?: string[];
  recent?: string[];
  rail?: RailId;
  mixWild?: number;
  photos?: string[];
  looks?: Record<string, { ids: string[]; amount: number; pick: { mode: "all" | "largest" | "picked"; ids: number[] } }>;
}

/** Restores favourites, recent looks and the last session (photos that still exist, each with its looks). */
export async function loadRemembered(): Promise<void> {
  let v: Remembered = {};
  try {
    const raw = await SettingsService.ModuleState(MODULE_ID);
    if (raw) v = JSON.parse(raw) as Remembered;
  } catch {
    return;
  }
  const rail = v.rail;
  st().restore({
    ...(Array.isArray(v.favourites) ? { favourites: v.favourites.filter((x) => typeof x === "string") } : {}),
    ...(Array.isArray(v.recent) ? { recent: v.recent.filter((x) => typeof x === "string").slice(0, 24) } : {}),
    ...(typeof rail === "string" ? { rail } : {}),
    ...(typeof v.mixWild === "number" ? { mixWild: Math.min(1, Math.max(0, v.mixWild)) } : {}),
  });
  if (Array.isArray(v.photos) && v.photos.length > 0 && st().photos.length === 0) {
    try {
      const infos = (await FilesService.Stat(v.photos.slice(0, 200))) ?? [];
      const ok = infos.filter((i) => i.exists && !i.isDir).map((i) => i.path);
      if (ok.length > 0 && st().photos.length === 0) {
        st().addPhotos(ok);
        for (const p of ok) {
          const saved = v.looks?.[p];
          const doc = st().docs[p];
          if (!saved || !doc) continue;
          const stack = saved.ids.map((id) => lookById(id)).filter((l): l is GlamLook => !!l);
          if (stack.length === 0) continue;
          st().commit(p, { ...doc, stack, amount: Math.min(1.5, Math.max(0, saved.amount)), pick: saved.pick });
        }
        // Undo starts fresh after a restore.
        useGlam.setState({ history: {}, selected: ok[0] as string });
      }
    } catch {
      // Nothing to restore.
    }
  }
}

/** The state to save: only looks that can be found again by id (built-ins and Mine). */
export function rememberedState(): Remembered {
  const s = st();
  const looks: NonNullable<Remembered["looks"]> = {};
  for (const p of s.photos) {
    const d = s.docs[p];
    if (!d) continue;
    const ids = d.stack.filter((l) => !!lookById(l.id, s.mine)).map((l) => l.id);
    if (ids.length > 0) looks[p] = { ids, amount: d.amount, pick: d.pick };
  }
  return { favourites: s.favourites, recent: s.recent, rail: s.rail, mixWild: s.mixWild, photos: s.photos, looks };
}

export async function rememberNow(): Promise<void> {
  try {
    await SettingsService.SetModuleState(MODULE_ID, JSON.stringify(rememberedState()));
  } catch {
    // Not worth a toast.
  }
}
