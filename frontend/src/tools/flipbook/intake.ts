/**
 * Getting pictures, videos and `.flipbook` files into a flipbook: how dropped
 * and sent files are told apart, and the three import jobs behind
 * `FlipbookService` (photos, video, package), each followed to its result.
 */
import { FlipbookService, type FlipImportedFrame, type FlipSkippedFile } from "@/lib/api";
import { extOf } from "@/tools/_kit/accepts";
import { waitForJob } from "./jobs";

export const IMAGE_EXTS = ["jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif"] as const;
export const VIDEO_EXTS = ["mp4", "mov", "m4v", "mkv", "webm", "avi", "wmv"] as const;
export const PACKAGE_EXT = "flipbook";

export interface Intake {
  images: string[];
  videos: string[];
  packages: string[];
  other: string[];
}

/** Sorts dropped or sent files by what Flipbook does with them. */
export function classify(paths: readonly string[]): Intake {
  const out: Intake = { images: [], videos: [], packages: [], other: [] };
  for (const p of paths) {
    const e = extOf(p);
    if ((IMAGE_EXTS as readonly string[]).includes(e)) out.images.push(p);
    else if ((VIDEO_EXTS as readonly string[]).includes(e)) out.videos.push(p);
    else if (e === PACKAGE_EXT) out.packages.push(p);
    else out.other.push(p);
  }
  return out;
}

export interface PhotoImport {
  frames: FlipImportedFrame[];
  skipped: FlipSkippedFile[];
}

export async function importPhotos(projectId: string, paths: readonly string[], o: { as?: "photo" | "guide"; hold?: number; after?: string } = {}): Promise<PhotoImport> {
  const job = await FlipbookService.ImportPhotos(projectId, [...paths], { fit: "cover", sort: "name", as: o.as ?? "photo", hold: o.hold ?? 1, after: o.after ?? "" });
  await waitForJob(job.id);
  const r = await FlipbookService.ImportResult(job.id);
  return { frames: r.frames ?? [], skipped: r.skipped ?? [] };
}

export interface VideoImportOptions {
  startMs: number;
  endMs: number;
  every: number;
  as: "photo" | "guide";
  after?: string;
}

export async function importVideo(projectId: string, path: string, o: VideoImportOptions): Promise<PhotoImport> {
  const job = await FlipbookService.ImportVideo(projectId, path, { startMs: o.startMs, endMs: o.endMs, every: Math.max(1, o.every), as: o.as, after: o.after ?? "" });
  await waitForJob(job.id);
  const r = await FlipbookService.ImportResult(job.id);
  return { frames: r.frames ?? [], skipped: r.skipped ?? [] };
}

/** Imports a `.flipbook` file as a new flipbook and returns its project ID ("" when nothing came in). */
export async function importPackage(path: string): Promise<{ project: string; skipped: FlipSkippedFile[] }> {
  const job = await FlipbookService.ImportPackage(path);
  await waitForJob(job.id);
  const r = await FlipbookService.ImportResult(job.id);
  return { project: r.project ?? "", skipped: r.skipped ?? [] };
}

/** "3 photos" / "1 photo". */
export const photosLabel = (n: number): string => `${n} photo${n === 1 ? "" : "s"}`;

/** A new HD flipbook for stop-motion; the caller opens it into Shoot mode. */
export async function createShootBook(): Promise<{ id: string; name: string }> {
  const name = "Stop-motion";
  const id = await FlipbookService.Create(name, "hd", 0, 0, 12, "#f6f1e3");
  return { id, name };
}

/** A new flipbook to receive photos or a video's frames (HD; 8 fps for photos, 12 for video). */
export async function createImportBook(name: string, fps: number): Promise<{ id: string; name: string }> {
  const id = await FlipbookService.Create(name, "hd", 0, 0, fps, "#f6f1e3");
  return { id, name };
}
