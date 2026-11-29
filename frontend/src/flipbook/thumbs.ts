/**
 * Cover and reel thumbnails (SPEC §5.2): `thumb.jpg` (the cover frame, at most
 * 512 px on the long side) and `reel.jpg` (a sprite of at most 16 frames, each
 * 160 px wide, in one row). Frames are composited with the exact CPU rule
 * (backdrop photo or paper, visible inks bottom to top, never the guide or
 * onion skin) and scaled nearest-neighbour so ink stays crisp. Canvas creation
 * is injected so tests run without a DOM canvas.
 */
import type { InkStore, RenderThumbs } from "./api";
import { compositeFrame, scaleNearest } from "./composite/cpu";
import type { ComposeFrame, FlipDoc, FlipFrame, InkBitmap, PhotoImage } from "./types";

export const COVER_MAX = 512;
export const REEL_FRAME_WIDTH = 160;
export const REEL_MAX_FRAMES = 16;

/** The output surface: draw RGBA blocks, then read a JPEG data URL. */
export interface ThumbCanvas {
  putRGBA(rgba: Uint8ClampedArray, w: number, h: number, x: number, y: number): void;
  toDataURL(type: "image/jpeg", quality: number): string;
}
export interface ThumbDeps {
  createCanvas(w: number, h: number): ThumbCanvas;
}

export const domThumbDeps: ThumbDeps = {
  createCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("No 2D canvas for thumbnails");
    return {
      putRGBA(rgba, rw, rh, x, y) {
        ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, rw, rh), x, y);
      },
      toDataURL: (type, q) => c.toDataURL(type, q),
    };
  },
};

/** Which frame indexes the reel shows: all of them up to 16, else 16 evenly spread (first and last included). */
export function reelIndexes(count: number): number[] {
  if (count <= 0) return [];
  if (count <= REEL_MAX_FRAMES) return Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: REEL_MAX_FRAMES }, (_, i) => Math.round((i * (count - 1)) / (REEL_MAX_FRAMES - 1)));
}

/** The frame used for the cover: `doc.cover` when it names a frame, else the first. */
export function coverFrame(doc: FlipDoc): FlipFrame | undefined {
  return doc.frames.find((f) => f.id === doc.cover) ?? doc.frames[0];
}

async function compose(doc: FlipDoc, store: InkStore, photo: (id: string) => Promise<PhotoImage | null>, f: FlipFrame): Promise<ComposeFrame> {
  const layers: ComposeFrame["layers"] = [];
  for (const l of doc.layers) {
    let bitmap: InkBitmap | null = null;
    if (!l.hidden && f.inked.includes(l.id)) bitmap = await store.get(f.id, l.id);
    layers.push({ id: l.id, hidden: l.hidden, bitmap });
  }
  return { id: f.id, rev: f.rev, paper: f.paper || doc.paper, photo: f.photo ? await photo(f.photo) : null, guide: null, guideOpacity: 0, layers };
}

function fit(w: number, h: number, maxSide: number): [number, number] {
  const s = Math.min(1, maxSide / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

export function createRenderThumbs(deps: ThumbDeps): RenderThumbs {
  return async (doc, store, photo) => {
    const { width: w, height: h } = doc;
    const render = async (f: FlipFrame | undefined, tw: number, th: number): Promise<Uint8ClampedArray> => {
      const cf: ComposeFrame = f
        ? await compose(doc, store, photo, f)
        : { id: "", rev: 0, paper: doc.paper, photo: null, guide: null, guideOpacity: 0, layers: [] };
      const full = compositeFrame(w, h, doc.inks, cf, doc.paper);
      return tw === w && th === h ? full : scaleNearest(full, w, h, tw, th);
    };

    const [cw, ch] = fit(w, h, COVER_MAX);
    const cover = deps.createCanvas(cw, ch);
    cover.putRGBA(await render(coverFrame(doc), cw, ch), cw, ch, 0, 0);

    const idx = reelIndexes(doc.frames.length);
    const rw = Math.min(REEL_FRAME_WIDTH, w);
    const rh = Math.max(1, Math.round((h * rw) / w));
    const reel = deps.createCanvas(rw * Math.max(1, idx.length), rh);
    if (idx.length === 0) reel.putRGBA(await render(undefined, rw, rh), rw, rh, 0, 0);
    for (let i = 0; i < idx.length; i++) reel.putRGBA(await render(doc.frames[idx[i] as number], rw, rh), rw, rh, i * rw, 0);

    return { thumb: cover.toDataURL("image/jpeg", 0.85), reel: reel.toDataURL("image/jpeg", 0.8) };
  };
}

/** `renderThumbs` (SPEC api.ts) with real canvases. */
export const renderThumbs: RenderThumbs = (doc, store, photo) => createRenderThumbs(domThumbDeps)(doc, store, photo);
