/**
 * Album covers as pictures: the square copy core/arrange/art keeps, by any file
 * of the song. Asked for once per song, together, and shared by every tool.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { ArrangeService, MediaService } from "@/lib/api";

/** File path -> the cover's URL; "" = that song has none. */
export const useCovers = create<{ by: Record<string, string> }>(() => ({ by: {} }));
const asked = new Set<string>();

/** Finds the covers of songs (each one its files). Known ones cost nothing. */
export async function loadCovers(songs: readonly (readonly string[])[]): Promise<void> {
  const todo = songs.filter((f) => f.length && f.some((p) => !asked.has(p)));
  if (!todo.length) return;
  for (const f of todo) for (const p of f) asked.add(p);
  try {
    const found = (await ArrangeService.SongCovers(todo.map((f) => [...f]))) ?? [];
    const urls = await Promise.all(found.map((p) => (p ? MediaService.URLFor(p).catch(() => "") : "")));
    const more: Record<string, string> = {};
    todo.forEach((f, i) => f.forEach((p) => (more[p] = urls[i] ?? "")));
    useCovers.setState((s) => ({ by: { ...s.by, ...more } }));
  } catch {
    for (const f of todo) for (const p of f) asked.delete(p);
  }
}

/** One song's cover URL ("" = none, or not found yet), by its files. */
export function useCover(files: readonly string[]): string {
  const key = files.join("|");
  useEffect(() => {
    if (key) void loadCovers([key.split("|")]);
  }, [key]);
  return useCovers((s) => (files[0] ? (s.by[files[0]] ?? "") : ""));
}

const pictures = new Map<string, Promise<ImageBitmap | null>>();

/** The cover decoded for a canvas or a texture, once for everyone (don't close it). null = it can't be read. */
export function coverPicture(url: string): Promise<ImageBitmap | null> {
  if (!url) return Promise.resolve(null);
  let p = pictures.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => createImageBitmap(b))
      .catch(() => {
        pictures.delete(url);
        return null;
      });
    pictures.set(url, p);
    if (pictures.size > 64) pictures.delete(pictures.keys().next().value!);
  }
  return p;
}

/** How wide and high a tone picture is. */
export const TONE = 256;

/** Cover URL -> how much ink each point of it takes, 0..255, TONE x TONE, stretched to use the whole range. */
export const useTones = create<{ by: Record<string, Uint8Array> }>(() => ({ by: {} }));
const toning = new Set<string>();

/** Reads a cover as a printer would: dark is ink. The result lands in useTones. */
export async function toneOf(url: string): Promise<void> {
  if (!url || toning.has(url)) return;
  toning.add(url);
  const pic = await coverPicture(url);
  if (!pic) return void toning.delete(url);
  const c = document.createElement("canvas");
  c.width = c.height = TONE;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return;
  g.imageSmoothingQuality = "high";
  g.drawImage(pic, 0, 0, TONE, TONE);
  useTones.setState((s) => ({ by: { ...s.by, [url]: stretch(g.getImageData(0, 0, TONE, TONE).data) } }));
}

/** RGBA to ink, with the darkest and lightest few per cent as the ends. Pure. */
export function stretch(rgba: ArrayLike<number>): Uint8Array {
  const n = rgba.length / 4;
  const out = new Uint8Array(n);
  const count = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const v = 255 - Math.round(0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!);
    out[i] = v;
    count[v]!++;
  }
  const at = (share: number) => {
    let left = n * share;
    for (let v = 0; v < 256; v++) if ((left -= count[v]!) <= 0) return v;
    return 255;
  };
  const lo = at(0.03);
  const hi = Math.max(lo + 24, at(0.97));
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, Math.round(((out[i]! - lo) / (hi - lo)) * 255)));
  return out;
}
