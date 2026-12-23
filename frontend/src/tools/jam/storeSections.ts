/**
 * The section map of a song, from what listening found: the places it clearly
 * changes (on 4-bar lines), and even cuts where it goes long without one.
 */
export interface MapSection {
  id: string;
  name: string;
  /** In bars of the song's loop. */
  bar: number;
  bars: number;
  /** Mean loudness 0..1. */
  energy: number;
}

export interface SectionSource {
  turns: ReadonlyArray<{ bar: number; amount: number }>;
  /** Loudness per bar. */
  energy: ReadonlyArray<number>;
}

export function sectionsOf(source: SectionSource, loopBars: number): MapSection[] {
  const total = Math.max(1, Math.floor(loopBars));
  const cuts = [0];
  for (const t of [...source.turns].sort((a, b) => b.amount - a.amount)) {
    const bar = Math.round(t.bar / 4) * 4;
    if (t.amount >= 0.2 && bar > 0 && bar < total && cuts.every((c) => Math.abs(c - bar) >= 4)) cuts.push(bar);
  }
  cuts.sort((a, b) => a - b);
  const longest = total <= 16 ? 4 : 8;
  const all: number[] = [];
  for (let i = 0; i < cuts.length; i++) {
    const from = cuts[i]!;
    const to = cuts[i + 1] ?? total;
    all.push(from);
    if (to - from > longest * 2) for (let b = from + longest; b <= to - 4; b += longest) all.push(b);
    else if (cuts.length === 1 && total > longest) for (let b = longest; b <= total - 4; b += longest) all.push(b);
  }
  const loud = (from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += source.energy[i] ?? 0;
    return sum / Math.max(1, to - from);
  };
  const seen = new Map<string, number>();
  const peak = Math.max(1e-6, ...all.map((b, i) => loud(b, all[i + 1] ?? total)));
  return all.map((bar, i) => {
    const to = all[i + 1] ?? total;
    const energy = loud(bar, to);
    const half = Math.floor((bar + to) / 2);
    const kind = loud(half, to) - loud(bar, half) > 0.18 ? "Build" : energy > peak * 0.85 ? "Full" : energy < peak * 0.55 ? "Quiet" : "Middle";
    const n = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, n);
    return { id: `s${bar}`, name: n > 1 ? `${kind} ${n}` : kind, bar, bars: to - bar, energy: Math.min(1, energy) };
  });
}
