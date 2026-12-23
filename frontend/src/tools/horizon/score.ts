/** How a piece becomes the Score the mixer plays. Go does the same in modules/horizon/score.go: change both. */
import type { Arrange } from "@/lib/api";
import { activePath, blocksOf, songBars, type Doc } from "./model";

export function scoreOf(d: Doc, solo: readonly string[] = []): Arrange.Score {
  const gain = new Map(d.parts.map((p) => [p.id, p.gainDb]));
  const blocks = blocksOf(d)
    .filter((b) => gain.has(b.source))
    .map((b) => ({ ...b, gainDb: b.gainDb + (gain.get(b.source) ?? 0), muted: b.muted || (solo.length > 0 && !solo.includes(b.source)) }));
  return {
    tempoBpm: d.tempoBpm,
    bars: songBars(d),
    key: d.key,
    sources: d.parts.map((p) => ({
      id: p.id,
      path: p.path,
      name: p.name,
      group: "",
      role: p.role,
      lane: "",
      bars: p.bars,
      grid: p.grid,
      key: p.key,
      shift: 0,
      leaveAs: p.leaveAs,
      swing: 0,
      swingGrid: 0,
      friends: p.friends,
    })),
    blocks,
    sections: activePath(d).sections,
    onPurpose: d.onPurpose,
    finish: d.finish,
    seed: d.seed,
  };
}
