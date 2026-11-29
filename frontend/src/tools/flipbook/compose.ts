/**
 * Builds what a compositor draws: a frame's layers from the ink cache, its
 * photo and guide, and the onion-skin neighbours. Photos come through
 * `FlipbookService.PhotoURL` as decoded bitmaps (cached, a missing one is
 * remembered so the studio can offer to remove it).
 */
import type { InkStore } from "@/flipbook/api";
import type { ComposeFrame, ComposeLayer, FlipDoc, FlipView, InkBitmap, OnionFrame, OnionFrames, PhotoImage } from "@/flipbook/types";
import { FlipbookService } from "@/lib/api";

const photoCache = new Map<string, Promise<ImageBitmap | null>>();
const missing = new Set<string>();
const missingListeners = new Set<(ids: string[]) => void>();

export function onMissingPhotos(fn: (ids: string[]) => void): () => void {
  missingListeners.add(fn);
  return () => missingListeners.delete(fn);
}

export function clearPhotoCache(): void {
  photoCache.clear();
  missing.clear();
}

export function loadPhoto(projectId: string, photoId: string): Promise<ImageBitmap | null> {
  const k = `${projectId}/${photoId}`;
  const hit = photoCache.get(k);
  if (hit) return hit;
  const p = (async () => {
    try {
      const url = await FlipbookService.PhotoURL(projectId, photoId);
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      return await createImageBitmap(await res.blob());
    } catch {
      missing.add(photoId);
      for (const f of missingListeners) f([...missing]);
      return null;
    }
  })();
  photoCache.set(k, p);
  return p;
}

export interface ComposeCtx {
  projectId: string;
  doc: FlipDoc;
  store: InkStore;
}

async function layerBitmap(ctx: ComposeCtx, frameId: string, layer: ComposeLayer["id"], inked: boolean): Promise<InkBitmap | null> {
  return ctx.store.peek(frameId, layer) ?? (inked ? ctx.store.get(frameId, layer) : null);
}

/** One frame ready to draw (null when the index is out of range). */
export async function buildFrame(ctx: ComposeCtx, index: number, o: { photo?: boolean; guide?: boolean; guideOpacity?: number } = {}): Promise<ComposeFrame | null> {
  const fr = ctx.doc.frames[index];
  if (!fr) return null;
  const layers: ComposeLayer[] = [];
  for (const l of ctx.doc.layers) layers.push({ id: l.id, hidden: l.hidden, bitmap: await layerBitmap(ctx, fr.id, l.id, fr.inked.includes(l.id)) });
  const photo: PhotoImage | null = o.photo !== false && fr.photo ? await loadPhoto(ctx.projectId, fr.photo) : null;
  const guide: PhotoImage | null = o.guide && fr.guide ? await loadPhoto(ctx.projectId, fr.guide) : null;
  return { id: fr.id, rev: fr.rev, paper: fr.paper || ctx.doc.paper, photo, guide, guideOpacity: o.guideOpacity ?? 0, layers };
}

/**
 * A frame from what's already decoded (playback): null when an inked layer
 * isn't decoded yet (the caller keeps showing the previous frame and asks for
 * a load with `warm`).
 */
export function buildFrameNow(ctx: ComposeCtx, index: number, photos: ReadonlyMap<string, ImageBitmap | null>): ComposeFrame | null {
  const fr = ctx.doc.frames[index];
  if (!fr) return null;
  const layers: ComposeLayer[] = [];
  for (const l of ctx.doc.layers) {
    const bmp = ctx.store.peek(fr.id, l.id);
    if (!bmp && fr.inked.includes(l.id)) return null;
    layers.push({ id: l.id, hidden: l.hidden, bitmap: bmp });
  }
  let photo: PhotoImage | null = null;
  if (fr.photo) {
    if (!photos.has(fr.photo)) return null;
    photo = photos.get(fr.photo) ?? null;
  }
  return { id: fr.id, rev: fr.rev, paper: fr.paper || ctx.doc.paper, photo, guide: null, guideOpacity: 0, layers };
}

/** Decodes a frame's layers and photo so `buildFrameNow` can use them. */
export async function warm(ctx: ComposeCtx, index: number, photos: Map<string, ImageBitmap | null>): Promise<void> {
  const fr = ctx.doc.frames[index];
  if (!fr) return;
  await Promise.all(fr.inked.map((l) => ctx.store.get(fr.id, l)));
  if (fr.photo && !photos.has(fr.photo)) photos.set(fr.photo, await loadPhoto(ctx.projectId, fr.photo));
}

/** The onion-skin neighbours of `index` (nothing when it's off or there are none). */
export async function buildOnion(ctx: ComposeCtx, index: number, view: FlipView, on: boolean): Promise<OnionFrames | undefined> {
  if (!on) return undefined;
  const { before, after, opacity, tint, photos } = view.onion;
  const frames: OnionFrame[] = [];
  for (let d = 1; d <= before; d++) {
    const f = await buildFrame(ctx, index - d, { photo: photos });
    if (f) frames.push({ frame: f, side: "before", distance: d });
  }
  for (let d = 1; d <= after; d++) {
    const f = await buildFrame(ctx, index + d, { photo: photos });
    if (f) frames.push({ frame: f, side: "after", distance: d });
  }
  return frames.length ? { frames, opacity, tint, photos } : undefined;
}
