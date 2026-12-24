/** The sheet's voices as sung lines, in bars of their own recordings at a print's tempo. */
import { useMemo } from "react";
import { factor, trackIndex, type Doc } from "../model";
import { useOverprint } from "../session";
import { linesOf, type SungLine, type Word } from "../words";

const NONE: Record<string, readonly Word[]> = {};

export function useWords(doc: Doc, bpm: number): ReadonlyMap<string, readonly SungLine[]> {
  const sung = useOverprint((x) => (x.wordsOn ? x.sungWords : NONE));
  return useMemo(() => {
    const out = new Map<string, readonly SungLine[]>();
    for (const [id, p] of trackIndex(doc)) {
      const words = sung[p.track.path];
      if (!words?.length || !p.group.grid.bpm) continue;
      const f = factor(p.group.grid.bpm, bpm);
      out.set(id, linesOf(words, p.group.grid, p.track.offsetMs).map((l) => ({ ...l, from: l.from * f, to: l.to * f })));
    }
    return out;
  }, [doc, sung, bpm]);
}
