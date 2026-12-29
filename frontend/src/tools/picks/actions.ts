/**
 * What Picks does through services: sessions, loading, the debounced save,
 * the analysis follow-up, Suggest, Regroup and Export. Only the window that
 * hosts the store runs these (replicas never save or submit jobs; the panels
 * that call them are not poppable).
 *
 * Analysis follow-up: while `doc.analyzed === 0` the hosting view polls `Load`
 * every ANALYSIS_POLL_MS (up to ANALYSIS_POLL_MAX tries) and merges the groups
 * and quality in without touching the user's decisions. Polling rather than
 * following the quiet `picks-analyze` job keeps this independent of which job
 * the backend submits (Create, Regroup).
 */
import { toast } from "@/components";
import { FilesService, PicksService, type PicksExportOptions, type PicksVersionInfo, type ProjectInfo } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { toAppError } from "@/lib/errors";
import { saveTextAs } from "@/lib/saveText";
import { useJobs } from "@/state/jobs";
import { DEFAULT_TARGET, normalizeDoc, toWire, type Doc } from "./logic";
import { modeToOpen, usePicks } from "./store";

export const SAVE_DEBOUNCE_MS = 600;
export const ANALYSIS_POLL_MS = 3000;
export const ANALYSIS_POLL_MAX = 200;

export const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff", ".heic", ".heif", ".bmp"];

const st = () => usePicks.getState();

// ---- sessions ----

export async function listSessions(): Promise<ProjectInfo[]> {
  return (await PicksService.Sessions()) ?? [];
}

/** Puts a loaded document on screen as the open session. */
function adoptSession(id: string, doc: Doc, restored = false): void {
  const want = modeToOpen(id);
  st().openDoc(id, doc);
  // A restored document with no funnel must not get one made (that would be an edit and a save).
  if (restored && want === "rounds" && !doc.funnel) return;
  // Picks opens on the wall: at the funnel's round, the Report once finished. Unless the session was left in
  // another mode (SPEC §13).
  if (want === "rounds") {
    st().startRounds();
    const f = st().doc?.funnel;
    if (f && f.finished > 0 && f.round !== 5) st().setRound(5);
  } else if (want === "grid") st().setMode("grid");
}

/** Loads a session into the store (flushes the open one first). */
export async function openSession(id: string): Promise<boolean> {
  await flushSave();
  try {
    adoptSession(id, normalizeDoc(await PicksService.Load(id)));
    return true;
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return false;
  }
}

// ---- versions (docs/specs/project-history.md) ----

// TEMPORARY: the generated service has these once the bindings are regenerated; then this cast goes.
const picksVersionsApi = PicksService as unknown as {
  Versions(id: string): Promise<PicksVersionInfo[] | null>;
  RestoreVersion(id: string, versionId: string): Promise<Parameters<typeof normalizeDoc>[0]>;
};

/** A session's kept versions, newest first. */
export async function listVersions(id: string): Promise<PicksVersionInfo[]> {
  return (await picksVersionsApi.Versions(id)) ?? [];
}

/**
 * Puts a version back. What is unsaved is saved first (so the current document is kept as a version too); when
 * the session is open, the store adopts the restored document as it is (not an edit, nothing to save).
 */
export async function restoreVersion(id: string, versionId: string, when: number): Promise<boolean> {
  try {
    await flushSave();
    const doc = normalizeDoc(await picksVersionsApi.RestoreVersion(id, versionId));
    if (st().id === id) adoptSession(id, doc, true);
    toast({ title: `Restored the version from ${new Date(when).toLocaleString()}`, tone: "success" });
    return true;
  } catch (e) {
    toast({ title: "Couldn't restore that version", description: toAppError(e).message, tone: "danger" });
    return false;
  }
}

export async function createSession(name: string, inputs: string[], target: number): Promise<boolean> {
  try {
    const info = await PicksService.Create(name.trim(), inputs, target || DEFAULT_TARGET);
    const ok = await openSession(info.id);
    if (ok) st().startRounds(); // a new session opens in Round 1 (Phase 27 §2)
    return ok;
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return false;
  }
}

export async function renameSession(id: string, name: string): Promise<void> {
  try {
    await PicksService.Rename(id, name);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

export async function deleteSession(id: string): Promise<void> {
  try {
    await PicksService.Delete(id);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

export async function closeToSessions(): Promise<void> {
  await flushSave();
  st().closeSession();
}

// ---- adding pictures ----

/** Keeps pictures (by extension) and tells how many were skipped. */
export function pictureInputs(paths: readonly string[]): { ok: string[]; skipped: number } {
  const ok = paths.filter((p) => IMAGE_EXTS.some((e) => p.toLowerCase().endsWith(e)));
  return { ok: [...new Set(ok)], skipped: paths.length - ok.length };
}

export async function pickPictures(): Promise<string[]> {
  try {
    return (await FilesService.PickWith("Choose the pictures to go through", IMAGE_EXTS, true)) ?? [];
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
    return [];
  }
}

// ---- saving ----

let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> = Promise.resolve();
let failedToast = false; // one sticky "couldn't save" toast at a time, until a save works again

/** Saves now when there is something unsaved. Replicas never reach this (no view mounts the autosave there). */
export function saveNow(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  inflight = inflight.then(async () => {
    const { id, doc, dirty } = st();
    if (!doc || !id || !dirty) return;
    usePicks.setState({ dirty: false }); // edits during the call set it again
    try {
      await PicksService.Save(id, toWire(doc));
      failedToast = false;
    } catch (e) {
      usePicks.setState({ dirty: true });
      // Stays until dismissed: unsaved work is not something to miss. The hint says the work is kept.
      if (!failedToast) {
        failedToast = true;
        const ae = toAppError(e);
        toast({ title: "Couldn't save the session", description: [ae.message, ae.hint].filter(Boolean).join(". "), tone: "danger", duration: 0 });
      }
    }
  });
  return inflight;
}

/** Saves what is pending and waits for any save in flight. */
export function flushSave(): Promise<void> {
  return saveNow();
}

/**
 * Debounced autosave: every edit schedules a save SAVE_DEBOUNCE_MS later.
 * Returns the stop function (which flushes).
 */
export function startAutosave(): () => void {
  const unsub = usePicks.subscribe((s, prev) => {
    if (!s.dirty || s.doc === prev.doc) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void saveNow(), SAVE_DEBOUNCE_MS);
  });
  return () => {
    unsub();
    void saveNow();
  };
}

// ---- analysis ----

/** Reads the session again and merges the analysis in. Resolves true when grouping is done. */
export async function reloadAnalysis(): Promise<boolean> {
  const { id } = st();
  if (!id) return true;
  try {
    const server = normalizeDoc(await PicksService.Load(id));
    if (st().id !== id) return true;
    st().adoptAnalysis(server);
    return server.analyzed > 0;
  } catch {
    return false;
  }
}

export async function regroup(): Promise<void> {
  const { id } = st();
  if (!id) return;
  await flushSave();
  try {
    const job = await PicksService.Regroup(id);
    useJobs.getState().upsert(job);
    usePicks.setState((s) => (s.doc ? { doc: { ...s.doc, analyzed: 0 } } : s));
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
  }
}

// ---- rounds ----

/** Asks the server to read the pictures' sizes and takes them in (quietly: unknown pictures lay out as 3:2 meanwhile). */
export async function fillSizes(): Promise<void> {
  const { id } = st();
  if (!id) return;
  await flushSave();
  try {
    const server = normalizeDoc(await PicksService.FillSizes(id));
    if (st().id === id) st().adoptSizes(server);
  } catch {
    // keep the 3:2 guess
  }
}

/** Makes the final round's likes the picks (the saved document). The new document, or null after a toast. */
export async function finishRoundsCall(): Promise<Doc | null> {
  const { id } = st();
  if (!id) return null;
  await flushSave();
  try {
    return normalizeDoc(await PicksService.FinishRounds(id));
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return null;
  }
}

/** Writes the report files (.md and .csv) into the Picks folder; the job id ("" after a toast). */
export async function saveRoundsReport(): Promise<string> {
  const { id } = st();
  if (!id) return "";
  await flushSave();
  try {
    const job = await PicksService.Export({ projectId: id, list: false, sheet: false, copies: false, report: true, collections: false, folder: "" });
    useJobs.getState().upsert(job);
    return job.id;
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return "";
  }
}

/** Writes the report and the collection folders (SPEC §16) into the Picks folder; the job id ("" after a toast). */
export async function makeRoundsFolders(): Promise<string> {
  const { id } = st();
  if (!id) return "";
  await flushSave();
  try {
    const job = await PicksService.Export({ projectId: id, list: false, sheet: false, copies: false, report: true, collections: true, folder: "" });
    useJobs.getState().upsert(job);
    return job.id;
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return "";
  }
}

/** Puts the final picks' names (one per line) on the clipboard. */
export async function copyPickNames(text: string): Promise<void> {
  await copyText(text, { what: "the names" });
}

/** Puts the report's Markdown on the clipboard. */
export async function copyRoundsReport(): Promise<void> {
  const { id } = st();
  if (!id) return;
  await flushSave();
  try {
    await copyText(await PicksService.ReportMarkdown(id), { what: "the report" });
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
  }
}

/** Stops the background thumbnail warm-up (an empty order cancels it). */
export function stopWarming(): void {
  const { id } = st();
  if (id) void Promise.resolve()
      .then(() => PicksService.WarmThumbs(id, 640, []))
      .catch(() => undefined);
}

// ---- suggestions ----

export async function suggest(): Promise<void> {
  const { id } = st();
  if (!id) return;
  await flushSave();
  try {
    const server = normalizeDoc(await PicksService.Suggest(id));
    st().adoptSuggestions(server);
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
  }
}

// ---- export ----

export async function exportPicks(opts: Omit<PicksExportOptions, "projectId">): Promise<string> {
  const { id } = st();
  if (!id) return "";
  await flushSave();
  try {
    const job = await PicksService.Export({ ...opts, projectId: id });
    useJobs.getState().upsert(job);
    st().setExportJob(job.id);
    return job.id;
  } catch (e) {
    toast({ title: toAppError(e).message, description: toAppError(e).hint, tone: "danger" });
    return "";
  }
}

async function listText(): Promise<string | null> {
  const { id } = st();
  if (!id) return null;
  await flushSave();
  try {
    return await PicksService.ListText(id);
  } catch (e) {
    toast({ title: toAppError(e).message, tone: "danger" });
    return null;
  }
}

export async function copyList(): Promise<void> {
  const text = await listText();
  if (text !== null) await copyText(text, { what: "the list" });
}

export async function saveListAs(): Promise<void> {
  const text = await listText();
  if (text !== null) await saveTextAs(text, `${st().doc?.name || "picks"}.txt`);
}
