/**
 * The album covers a piece is painted from: each sound's file -> the picture of
 * its song, decoded once. The painting redraws when `by` changes.
 */
import { useEffect } from "react";
import { create } from "zustand";
import type { InkCover } from "@/blocks/looks/ink";
import { coverPicture, loadCovers, useCovers } from "@/lib/covers";
import { songName } from "@/lib/songName";

export const useArt = create<{ by: Readonly<Record<string, InkCover>> }>(() => ({ by: {} }));

/** A piece's files, gathered into songs (stems of one song share its cover). */
export function songsOf(paths: readonly string[]): string[][] {
  const songs = new Map<string, Set<string>>();
  for (const p of paths) {
    const title = songName(p).title;
    songs.set(title, (songs.get(title) ?? new Set()).add(p));
  }
  return [...songs.values()].map((s) => [...s].sort());
}

/** Someone else may be asking already: wait (not for ever) until every file has its answer. */
function answered(paths: readonly string[]): Promise<void> {
  const done = () => paths.every((p) => useCovers.getState().by[p] !== undefined);
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(limit);
      stop();
      resolve();
    };
    const stop = useCovers.subscribe(() => done() && finish());
    const limit = setTimeout(finish, 4000);
  });
}

/** Finds and decodes the covers of these files. Known ones cost nothing and change nothing. */
export async function loadArt(paths: readonly string[]): Promise<Readonly<Record<string, InkCover>>> {
  if (!paths.length) return useArt.getState().by;
  await loadCovers(songsOf(paths));
  await answered(paths);
  const urls = useCovers.getState().by;
  const got = await Promise.all(paths.map(async (path) => ({ path, key: urls[path] ?? "", image: await coverPicture(urls[path] ?? "") })));
  const by = useArt.getState().by;
  const news = got.filter((g) => g.image && by[g.path]?.key !== g.key);
  if (news.length) useArt.setState({ by: { ...by, ...Object.fromEntries(news.map((g) => [g.path, { key: g.key, image: g.image! }])) } });
  return useArt.getState().by;
}

export function useSongArt(parts: readonly { path: string }[]): void {
  const key = parts.map((p) => p.path).join("\n");
  useEffect(() => {
    if (key) void loadArt(key.split("\n"));
  }, [key]);
}
