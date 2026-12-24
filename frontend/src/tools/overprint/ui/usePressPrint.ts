/** A print as the press draws it, each song's ink carrying its album cover. */
import { useEffect, useMemo } from "react";
import { loadCovers, toneOf, useCovers, useTones } from "@/lib/covers";
import type { PressPrint } from "@/blocks/looks/press";
import { pressPrintOf, type Doc, type Group, type Print, type Study } from "../model";

/** Finds the covers of a sheet's songs; anything that shows them just reads them. */
export function useSheetCovers(doc: Doc): void {
  const key = doc.groups.map((g) => g.tracks.map((t) => t.path).join("|")).join("\n");
  useEffect(() => {
    if (key) void loadCovers(key.split("\n").map((x) => x.split("|").filter(Boolean)));
  }, [key]);
}

/** A song's cover URL, whichever of its files it was found by. */
export const coverOf = (g: Group, by: Record<string, string>): string => g.tracks.map((t) => by[t.path]).find(Boolean) ?? "";

export function usePressPrint(doc: Doc, print: Print, studies: ReadonlyMap<string, Study>): PressPrint;
export function usePressPrint(doc: Doc, print: Print | null, studies: ReadonlyMap<string, Study>): PressPrint | null;
export function usePressPrint(doc: Doc, print: Print | null, studies: ReadonlyMap<string, Study>): PressPrint | null {
  const by = useCovers((x) => x.by);
  const tones = useTones((x) => x.by);
  // only this print's own songs: another cover arriving redraws nothing here
  const used = useMemo(() => {
    const on = new Set(print?.blocks.map((b) => b.source));
    return doc.groups.filter((g) => g.tracks.some((t) => on.has(t.id))).map((g) => coverOf(g, by)).filter(Boolean).sort().join("\n");
  }, [doc.groups, print, by]);
  useEffect(() => {
    for (const url of used.split("\n")) if (url) void toneOf(url);
  }, [used]);
  const ready = used.split("\n").filter((u) => tones[u]).join("\n");
  return useMemo(() => {
    if (!print) return null;
    const cover = useCovers.getState().by;
    const tone = useTones.getState().by;
    return pressPrintOf(doc, print, studies, (g) => tone[coverOf(g, cover)]);
    // `ready` says which covers have come in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, print, studies, ready]);
}
