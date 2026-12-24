/** Where each song's own chorus is, so the bed can mark it wherever it has been laid. */
import { useEffect, useMemo, useState } from "react";
import { OverprintService } from "@/lib/api";
import type { Block, Doc, Print } from "../model";

export type Choruses = ReadonlyMap<string, readonly (readonly [number, number])[]>;

/** Asked once per set of songs and grids: the songs don't change under her hands. */
export function useChoruses(doc: Doc, print: Print): Choruses {
  const [found, setFound] = useState<Choruses>(new Map());
  const key = useMemo(() => JSON.stringify(doc.groups.map((g) => [g.grid.bpm, g.grid.firstMs, g.tracks.map((t) => t.id)])), [doc.groups]);
  useEffect(() => {
    let on = true;
    Promise.resolve(OverprintService.NextOptions(doc as never, print.id, { section: "", continue: false, seed: 1 })).then(
      (got) => on && setFound(new Map((got.rows ?? []).map((r) => [r.source, (r.sects ?? []).filter((x) => x.kind.toLowerCase() === "chorus").map((x) => [x.bar, x.bars] as const)]))),
      () => undefined, // no mark is better than a wrong one
    );
    return () => void (on = false);
    // `key` is all of `doc` that matters here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, print.id]);
  return found;
}

/** The chorus stretches inside a block, in bars from the print's start. */
export function chorusIn(b: Block, f: number, choruses: readonly (readonly [number, number])[]): [number, number][] {
  const speed = b.speed || 1;
  const out: [number, number][] = [];
  for (const [from, bars] of choruses) {
    const a = Math.max(b.bar, b.bar + (from * f - b.offset) / speed);
    const z = Math.min(b.bar + b.bars, b.bar + ((from + bars) * f - b.offset) / speed);
    if (z - a > 0.25) out.push([a, z]);
  }
  return out;
}
