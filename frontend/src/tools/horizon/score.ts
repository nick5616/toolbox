/** How a piece becomes the Score the mixer plays. Go does the same in modules/horizon/score.go: change both. */
import type { Arrange } from "@/lib/api";
import { activePath, blocksOf, songBars, type Block, type Doc } from "./model";

/** A part this long is (a stem of) a whole song. */
export const WHOLE_BARS = 17;

/** A whole song plays as it was made: never thinned by Bloom or turned far down. Go: asMade. */
const asMade = (b: Block): Block => ({ ...b, bloom: b.stage ? b.bloom : [], gain: b.seed > 1 ? b.gain.map((g) => ({ ...g, v: Math.max(g.v, -4) })) : b.gain });

export function scoreOf(d: Doc, solo: readonly string[] = []): Arrange.Score {
  const whole = new Set(d.parts.filter((p) => p.bars >= WHOLE_BARS).map((p) => p.id));
  const gain = new Map(d.parts.map((p) => [p.id, p.gainDb]));
  const blocks = blocksOf(d)
    .filter((b) => gain.has(b.source))
    .map((b) => (whole.has(b.source) ? asMade(b) : b))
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
      shift: 0, voice: "", tone: 0,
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
