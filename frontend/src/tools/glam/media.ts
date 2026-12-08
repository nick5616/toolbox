/**
 * Opening a photo in Glam (SPEC §4.3, §7.3): the staged copy as preview and thumbnail pictures, and its faces:
 * `FaceState`; when the faces are missing, find them in the webview (`findFaces`, lazy: it pulls WebAssembly),
 * save them with `SaveFaces`, and read them back. Everything the browser does sits behind `seams`, so tests run it
 * with fakes.
 */
import { ErrorCode, GlamService, type GlamFaceState } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { releaseImageUrl, wholeImageUrl } from "@/lib/wholeImage";
import { fetchAll } from "@/viz/analysis";
import type { FindOptions, FoundFaces } from "@/glam/track";
import { parseFaceData } from "@/glam/track/format";
import type { FaceData } from "@/glam/types";
import { useGlam, type PhotoMedia } from "./store";

/** The longest side of the Stage's picture and of a thumbnail's. */
export const PREVIEW_LONG = 1600;
export const THUMB_LONG = 512;

export interface StagePictures {
  w: number;
  h: number;
  previewUrl: string;
  thumbUrl: string;
  /** For finding faces; the caller closes it. */
  bitmap: ImageBitmap | null;
}

export interface Seams {
  /** Reads the staged copy (a path, or a media URL) and makes the Stage's pictures. */
  loadStage(stage: string): Promise<StagePictures>;
  findFaces(photo: ImageBitmap, opts: FindOptions): Promise<FoundFaces>;
  fetchText(url: string): Promise<string>;
}

const IS_URL = /^(https?:|blob:|data:|\/media\/)/i;

async function scaledUrl(bitmap: ImageBitmap, long: number): Promise<string> {
  const k = Math.min(1, long / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * k));
  const h = Math.max(1, Math.round(bitmap.height * k));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This computer can't draw pictures here");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new Error("The picture couldn't be prepared");
  return URL.createObjectURL(blob);
}

const defaultSeams: Seams = {
  async loadStage(stage) {
    // A path is read whole into a blob URL; a media URL answers 4 MiB at a time, so it is read in ranges.
    const url = IS_URL.test(stage) ? stage : await wholeImageUrl(stage);
    try {
      const blob = /^(blob|data):/i.test(url) ? await (await fetch(url)).blob() : new Blob([(await fetchAll(url)) as BlobPart]);
      const bitmap = await createImageBitmap(blob);
      const [previewUrl, thumbUrl] = await Promise.all([scaledUrl(bitmap, PREVIEW_LONG), scaledUrl(bitmap, THUMB_LONG)]);
      return { w: bitmap.width, h: bitmap.height, previewUrl, thumbUrl, bitmap };
    } finally {
      releaseImageUrl(url);
    }
  },
  async findFaces(photo, opts) {
    const { findFaces } = await import("@/glam/track");
    return findFaces(photo, opts);
  },
  async fetchText(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`The face data couldn't be loaded (HTTP ${res.status})`);
    return res.text();
  },
};

let seams: Seams = defaultSeams;
/** Tests replace the browser-facing parts (null restores them). */
export function setSeamsForTest(s: Partial<Seams> | null): void {
  seams = s ? { ...defaultSeams, ...s } : defaultSeams;
}

const controllers = new Map<string, AbortController>();

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const set = (path: string, patch: Partial<PhotoMedia>) => useGlam.getState().patchMedia(path, patch);

async function readFaces(fs: GlamFaceState): Promise<FaceData | null> {
  if (fs.state !== "ready" || !fs.facesUrl) return null;
  return parseFaceData(await seams.fetchText(fs.facesUrl));
}

/** True when the models aren't installed (the Glam pack). */
async function modelsMissing(): Promise<boolean> {
  try {
    await GlamService.ModelURLs();
    return false;
  } catch (e) {
    return toAppError(e).code === ErrorCode.CodeDependencyMissing;
  }
}

/**
 * Opens a photo: pictures first (so the Stage shows it with the non-face layers at once), then its faces.
 * Calling it again for a photo that is open or opening does nothing; after an error it tries again.
 */
export async function openPhoto(path: string): Promise<void> {
  const cur = useGlam.getState().media[path];
  if (cur && cur.phase !== "error") return;
  const ctl = new AbortController();
  controllers.set(path, ctl);
  useGlam.getState().setMedia(path, { phase: "loading", progress: 0 });
  let bitmap: ImageBitmap | null = null;
  const gone = () => ctl.signal.aborted || !useGlam.getState().photos.includes(path);
  try {
    let fs = await GlamService.FaceState(path);
    if (gone()) return;
    const stage = await seams.loadStage(fs.stageUrl);
    bitmap = stage.bitmap;
    if (gone()) {
      release(stage.previewUrl, stage.thumbUrl);
      return;
    }
    set(path, {
      previewUrl: stage.previewUrl,
      thumbUrl: stage.thumbUrl,
      partsUrl: fs.partsUrl,
      w: fs.stageW || stage.w,
      h: fs.stageH || stage.h,
      date: fs.date,
    });
    let faces = await readFaces(fs);
    if (fs.state !== "ready") {
      if (await modelsMissing()) {
        set(path, { phase: "ready", needsModels: true, faces: null });
        return;
      }
      set(path, { phase: "finding", progress: 0 });
      if (!bitmap) throw new Error("The picture couldn't be read");
      const found = await seams.findFaces(bitmap, {
        maxFaces: 6,
        signal: ctl.signal,
        onProgress: (f) => set(path, { progress: f }),
      });
      if (gone()) return;
      await GlamService.SaveFaces(path, JSON.stringify(found.stored), base64(found.partsPng));
      fs = await GlamService.FaceState(path);
      faces = (await readFaces(fs)) ?? found.data;
      set(path, { partsUrl: fs.partsUrl });
    }
    if (gone()) return;
    const overrides = new Map((fs.moods ?? []).map((m) => [m.face, m.overrides ?? {}]));
    if (faces) {
      faces = { ...faces, faces: faces.faces.map((f, i) => ({ ...f, moods: { ...f.moods, ...(overrides.get(i) ?? {}) } })) };
    }
    useGlam.getState().setFaces(path, faces);
  } catch (e) {
    if (gone()) return;
    const err = toAppError(e);
    set(path, { phase: "error", error: err.message, errorHint: err.hint ?? "" });
  } finally {
    bitmap?.close?.();
    if (controllers.get(path) === ctl) controllers.delete(path);
  }
}

function release(...urls: string[]): void {
  for (const u of urls) if (u) releaseImageUrl(u);
}

/** Frees a photo's pictures and stops finding its faces. */
export function closePhoto(path: string): void {
  controllers.get(path)?.abort();
  const m = useGlam.getState().media[path];
  if (m) release(m.previewUrl, m.thumbUrl);
}

/** Forgets one photo's faces (or all with ""), on disk and here; the photos find them again when opened. */
export async function forgetFaces(path: string): Promise<void> {
  await GlamService.ForgetFaces(path);
  const paths = path ? [path] : useGlam.getState().photos;
  for (const p of paths) {
    closePhoto(p);
    useGlam.getState().dropMedia(p);
  }
  const sel = useGlam.getState().selected;
  if (sel && paths.includes(sel)) void openPhoto(sel);
}

/** A mood switched by hand (null = back to automatic): saved, and applied to the face in memory. */
export async function setMood(path: string, face: number, mood: string, on: boolean | null): Promise<void> {
  await GlamService.SetMood(path, face, mood, on);
  useGlam.getState().setFaceMood(path, face, mood, on);
}
