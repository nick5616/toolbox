/**
 * The finder (SPEC §4.1). Pure logic over two small model interfaces, so tests inject fakes and the real
 * MediaPipe models (mediapipe.ts) plug in at runtime. Coordinates: normalised 0..1 of the photo, x right, y DOWN.
 */
import { pointsBox } from "../face/geom";
import { FACE_POINTS, MAX_FACES, type Face, type FaceData } from "../types";

/** Long side the face model sees. */
export const FACE_MAX_SIDE = 2048;
/** Longest side of parts.png. */
export const PARTS_MAX_SIDE = 1024;
/** Longest side of a head crop handed to the segmenter. */
export const HEAD_MAX_SIDE = 512;
/** Head crop = face box × this, square. */
export const HEAD_SCALE = 2.6;
/** Tile size (fraction of the photo) for the small-faces retry. */
export const TILE_SIZE = 0.6;
/** Boxes overlapping this much are the same face. */
export const MERGE_IOU = 0.3;
/** Soft edge of a head crop, as a fraction of the crop's side. */
export const FEATHER = 0.12;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Whatever MediaPipe accepts as an image (a canvas, in practice). Opaque here. */
export type ImageLike = unknown;

/** A photo that can hand out scaled copies of a region. */
export interface PhotoSource {
  /** The photo's pixel size. */
  width: number;
  height: number;
  /** The region (normalised) drawn so its longer side is ≤ maxSide (never enlarged); returns the pixel size drawn. */
  draw(region: Rect, maxSide: number): { image: ImageLike; w: number; h: number };
}

/** One face as a model reports it, in the coordinates of the image it ran on. */
export interface RawFace {
  /** FACE_POINTS × 3: x, y in 0..1 of that image, z relative. */
  pts: Float32Array;
  /** 52, canonical order. */
  shapes: Float32Array;
  /** 16, column-major. */
  pose: number[];
  /** 0..1 (1 when the model doesn't say). */
  score: number;
}

export interface FaceModel {
  detect(image: ImageLike, numFaces: number): RawFace[];
}

/** Class per pixel: 0 background, 1 hair, 2 body-skin, 3 face-skin, 4 clothes, 5 others. */
export interface ClassMap {
  w: number;
  h: number;
  classes: Uint8Array;
}

export interface PartsModel {
  segment(image: ImageLike): ClassMap;
}

export interface FinderDeps {
  faces: FaceModel;
  parts: PartsModel;
  /** RGB bytes (w × h × 3) → a PNG without alpha. */
  encodePng(rgb: Uint8Array, w: number, h: number): Promise<Uint8Array>;
}

export interface FindRun {
  maxFaces?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number, what: string) => void;
}

export function abortError(): Error {
  const e = new Error("Cancelled");
  e.name = "AbortError";
  return e;
}

function check(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

// ---------------------------------------------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------------------------------------------

/** Maps a raw face from a region run (normalised to that region) back to the whole photo. */
export function mapFace(raw: RawFace, region: Rect): Face {
  const n = Math.min(FACE_POINTS, Math.floor(raw.pts.length / 3));
  const pts = new Float32Array(FACE_POINTS * 3);
  for (let i = 0; i < n; i++) {
    pts[i * 3] = region.x + (raw.pts[i * 3] as number) * region.w;
    pts[i * 3 + 1] = region.y + (raw.pts[i * 3 + 1] as number) * region.h;
    // z is relative to the face's scale; keep it in photo-width units like the full-photo run.
    pts[i * 3 + 2] = (raw.pts[i * 3 + 2] as number) * region.w;
  }
  return {
    box: pointsBox(pts, 3),
    score: Math.max(0, Math.min(1, raw.score)),
    pts,
    shapes: Float32Array.from(raw.shapes),
    pose: Float32Array.from(raw.pose),
    moods: {},
  };
}

export function boxIoU(a: readonly number[], b: readonly number[]): number {
  const [ax, ay, aw, ah] = a as [number, number, number, number];
  const [bx, by, bw, bh] = b as [number, number, number, number];
  const iw = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const ih = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const union = aw * ah + bw * bh - inter;
  return union > 0 ? inter / union : 0;
}

/** Largest first. Stable for equal areas. */
export function sortLargest<T extends { box: readonly number[] }>(faces: readonly T[]): T[] {
  const area = (f: T) => (f.box[2] as number) * (f.box[3] as number);
  return faces.map((f, i) => ({ f, i })).sort((a, b) => area(b.f) - area(a.f) || a.i - b.i).map((x) => x.f);
}

/** Merges duplicates (box IoU ≥ 0.3, the larger wins), largest first, at most `max`. */
export function mergeFaces(faces: readonly Face[], max: number): Face[] {
  const kept: Face[] = [];
  for (const f of sortLargest(faces)) {
    if (kept.some((k) => boxIoU(k.box, f.box) >= MERGE_IOU)) continue;
    kept.push(f);
  }
  return kept.slice(0, max);
}

/** The 4 overlapping tiles (top-left, top-right, bottom-left, bottom-right). */
export function tileRegions(): Rect[] {
  return gridTiles(2, TILE_SIZE);
}

/** n × n overlapping tiles of `size` (fraction of the photo), evenly spaced edge to edge. */
export function gridTiles(n: number, size: number): Rect[] {
  const step = n > 1 ? (1 - size) / (n - 1) : 0;
  const out: Rect[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) out.push({ x: c * step, y: r * step, w: size, h: size });
  return out;
}

/**
 * Faces narrower than this (fraction of the photo's width) are "small": the face model looks at a 128 px copy of
 * what it's given, so a group photo's faces need tiles (QA: 3 of 7 faces found in a crew photo without them).
 */
export const SMALL_FACE = 0.2;

export function clampMaxFaces(n: number | undefined): number {
  const v = Math.floor(n ?? MAX_FACES);
  return Math.max(1, Math.min(MAX_FACES, Number.isFinite(v) ? v : MAX_FACES));
}

// ---------------------------------------------------------------------------------------------------------------
// Parts map
// ---------------------------------------------------------------------------------------------------------------

/** Class → [R hair, G skin (255 face, 128 body), B person]. */
export const PART_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0], // background
  [255, 0, 255], // hair
  [0, 128, 255], // body skin
  [0, 255, 255], // face skin
  [0, 0, 255], // clothes
  [0, 0, 255], // others
];

/** parts.png size: the photo's aspect, long side ≤ 1024. */
export function partsSize(w: number, h: number): { w: number; h: number } {
  const k = Math.min(1, PARTS_MAX_SIDE / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** A face's head crop (normalised region of the photo): box × 2.6, square in pixels, clamped inside the photo. */
export function headRegion(box: readonly number[], photoW: number, photoH: number): Rect {
  const [bx, by, bw, bh] = box as [number, number, number, number];
  let side = Math.max(bw * photoW, bh * photoH) * HEAD_SCALE;
  side = Math.max(1, Math.min(side, photoW, photoH));
  const cx = (bx + bw / 2) * photoW;
  const cy = (by + bh / 2) * photoH;
  const x0 = Math.max(0, Math.min(photoW - side, cx - side / 2));
  const y0 = Math.max(0, Math.min(photoH - side, cy - side / 2));
  return { x: x0 / photoW, y: y0 / photoH, w: side / photoW, h: side / photoH };
}

function classRGB(c: number): readonly [number, number, number] {
  return PART_RGB[c] ?? PART_RGB[5] ?? [0, 0, 255];
}

/** The base map as RGB at ow × oh (nearest). */
export function classMapToRGB(map: ClassMap, ow: number, oh: number): Uint8Array {
  const out = new Uint8Array(ow * oh * 3);
  for (let y = 0; y < oh; y++) {
    const sy = Math.min(map.h - 1, Math.floor(((y + 0.5) / oh) * map.h));
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(map.w - 1, Math.floor(((x + 0.5) / ow) * map.w));
      const rgb = classRGB(map.classes[sy * map.w + sx] ?? 0);
      const o = (y * ow + x) * 3;
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
    }
  }
  return out;
}

/**
 * Replaces the RGB inside `region` (normalised) with the head crop's classes, feathered at the edges that are
 * inside the photo (edges on the photo's border don't fade: there is nothing outside to blend with).
 */
export function pasteHead(rgb: Uint8Array, ow: number, oh: number, region: Rect, map: ClassMap): void {
  const x0 = region.x * ow, y0 = region.y * oh, cw = region.w * ow, ch = region.h * oh;
  const feather = Math.max(1, FEATHER * Math.min(cw, ch));
  const eps = 0.5;
  const leftFree = x0 <= eps, topFree = y0 <= eps, rightFree = x0 + cw >= ow - eps, bottomFree = y0 + ch >= oh - eps;
  const px0 = Math.max(0, Math.floor(x0)), px1 = Math.min(ow, Math.ceil(x0 + cw));
  const py0 = Math.max(0, Math.floor(y0)), py1 = Math.min(oh, Math.ceil(y0 + ch));
  for (let y = py0; y < py1; y++) {
    const v = y + 0.5 - y0;
    if (v < 0 || v > ch) continue;
    const my = Math.min(map.h - 1, Math.floor((v / ch) * map.h));
    for (let x = px0; x < px1; x++) {
      const u = x + 0.5 - x0;
      if (u < 0 || u > cw) continue;
      const mx = Math.min(map.w - 1, Math.floor((u / cw) * map.w));
      let d = Infinity;
      if (!leftFree) d = Math.min(d, u);
      if (!rightFree) d = Math.min(d, cw - u);
      if (!topFree) d = Math.min(d, v);
      if (!bottomFree) d = Math.min(d, ch - v);
      const w = Math.max(0, Math.min(1, d / feather));
      if (w <= 0) continue;
      const nw = classRGB(map.classes[my * map.w + mx] ?? 0);
      const o = (y * ow + x) * 3;
      for (let c = 0; c < 3; c++) {
        const old = rgb[o + c] as number;
        rgb[o + c] = Math.round(old + ((nw[c] as number) - old) * w);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The finder
// ---------------------------------------------------------------------------------------------------------------

export interface Finder {
  find(photo: PhotoSource, run?: FindRun): Promise<{ data: FaceData; partsPng: Uint8Array }>;
}

export function createFinder(deps: FinderDeps): Finder {
  return {
    async find(photo, run = {}) {
      const max = clampMaxFaces(run.maxFaces);
      const progress = (f: number, what: string) => run.onProgress?.(f, what);
      check(run.signal);

      progress(0, "Looking for faces");
      const whole: Rect = { x: 0, y: 0, w: 1, h: 1 };
      const img = photo.draw(whole, FACE_MAX_SIDE);
      let found = deps.faces.detect(img.image, max).map((r) => mapFace(r, whole));
      check(run.signal);

      // No face, or only small ones: look again on tiles (2 × 2 when nothing was found, then 3 × 3 for small faces).
      const small = found.length === 0 || Math.max(...found.map((f) => f.box[2])) < SMALL_FACE;
      if (small && found.length < max) {
        // Very small faces (a crew photo: ≈ 5 % of the width) need 4 × 4 tiles to reach the model's ≈ 20 px minimum.
        const tiny = found.length > 0 && Math.max(...found.map((f) => f.box[2])) < 0.09;
        const fine = tiny ? gridTiles(4, 0.32) : gridTiles(3, 0.42);
        const tiles = found.length === 0 ? [...tileRegions(), ...fine] : fine;
        for (const [i, t] of tiles.entries()) {
          const ti = photo.draw(t, FACE_MAX_SIDE);
          for (const r of deps.faces.detect(ti.image, max)) found.push(mapFace(r, t));
          check(run.signal);
          progress(0.15 * ((i + 1) / tiles.length), "Looking for faces");
        }
      }
      const faces = mergeFaces(found, max);
      found = [];
      progress(0.2, "Finding hair and skin");

      const size = partsSize(photo.width, photo.height);
      const base = deps.parts.segment(photo.draw(whole, PARTS_MAX_SIDE).image);
      check(run.signal);
      const rgb = classMapToRGB(base, size.w, size.h);
      for (const [i, f] of faces.entries()) {
        const region = headRegion(f.box, photo.width, photo.height);
        const crop = photo.draw(region, HEAD_MAX_SIDE);
        pasteHead(rgb, size.w, size.h, region, deps.parts.segment(crop.image));
        check(run.signal);
        progress(0.2 + 0.7 * ((i + 1) / faces.length), "Finding hair and skin");
      }
      const partsPng = await deps.encodePng(rgb, size.w, size.h);
      check(run.signal);
      progress(1, "Done");
      return { data: { w: photo.width, h: photo.height, faces }, partsPng };
    },
  };
}
