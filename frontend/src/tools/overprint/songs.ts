/** The songs of a set: where each runs and who is in it. The twin of songsOf in modules/overprint/songs.go. */
import type { Doc, Group, Print, PrintSong } from "./model";

export interface SongSpan extends PrintSong {
  bar: number;
  bars: number;
  groups: Group[];
}

export function songsOf(doc: Doc, p: Print): SongSpan[] {
  const end = Math.max(p.bars, ...p.sections.map((s) => s.bar + s.bars));
  const starts = p.songs
    .flatMap((x) => {
      const sec = p.sections.find((s) => s.id === x.section);
      return sec ? [{ ...x, bar: sec.bar }] : [];
    })
    .sort((a, b) => a.bar - b.bar);
  if (!starts.length || starts[0]!.bar > 1e-6) starts.unshift({ id: "first", name: "", section: p.sections[0]?.id ?? "", bar: 0 });
  return starts.map((x, i) => {
    const bars = (starts[i + 1]?.bar ?? end) - x.bar;
    const groups = heardIn(doc, p, x.bar, x.bar + bars);
    return { ...x, bars, groups, name: x.name || groups.slice(0, 3).map((g) => g.name.split(" – ").pop()).join(" + ") || "Untitled" };
  });
}

/** The sheet's songs playing between two bars, most first. */
export function heardIn(doc: Doc, p: Print, from: number, to: number): Group[] {
  const much = new Map<Group, number>();
  for (const g of doc.groups) {
    const mine = new Set(g.tracks.map((t) => t.id));
    let n = 0;
    for (const b of p.blocks) if (!b.muted && mine.has(b.source)) n += Math.max(0, Math.min(to, b.bar + b.bars) - Math.max(from, b.bar));
    if (n > 0.5) much.set(g, n);
  }
  return [...much].sort((a, b) => b[1] - a[1]).map(([g]) => g);
}
