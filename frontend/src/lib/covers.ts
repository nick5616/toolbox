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
