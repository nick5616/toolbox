/** What each stem is doing now, with its recent past: live levels when there is audio, the curves when not. */
import type { BodyStem } from "@/blocks/looks/body";
import { sample } from "@/blocks/looks/common/rand";
import type { Player } from "./player";
import { barOfTime, barSeconds, type Song, type StemKind } from "./song";

const HISTORY = 64;
/** Seconds the history covers. */
const SPAN = 3;

export function createMeters(song: Song, player: Player) {
  const hits = new Map<StemKind, number>();
  const last = new Map<StemKind, number>();
  return (dt: number, mutes: Set<string>): BodyStem[] => {
    const t = player.time();
    const bar = barOfTime(song, t);
    return song.stems.map((s) => {
      const at = bar * s.perBar;
      const live = player.playing ? player.levels(s.kind) : null;
      const curve = sample(s.energy, at);
      const level = live ? Math.max(live.rms, live.low * 0.8) : curve;
      const rise = level - (last.get(s.kind) ?? level);
      last.set(s.kind, level);
      const hit = Math.max((hits.get(s.kind) ?? 0) * Math.exp(-dt * 9), Math.min(1, rise * 5));
      hits.set(s.kind, hit);
      const history = new Float32Array(HISTORY);
      const step = SPAN / HISTORY / barSeconds(song);
      let oi = s.onsets.length - 1;
      while (oi >= 0 && s.onsets[oi]!.bar > bar) oi--;
      for (let i = 0; i < HISTORY; i++) {
        const b = bar - i * step;
        if (s.kind === "drums") {
          // hits, so the combs flash and go dark between them
          while (oi >= 0 && s.onsets[oi]!.bar > b) oi--;
          const o = s.onsets[oi];
          history[i] = o ? Math.min(1, o.strength * 1.3) * Math.exp(-(b - o.bar) * barSeconds(song) * 7) : 0;
        } else history[i] = sample(s.energy, b * s.perBar);
      }
      history[0] = level;
      return { id: s.id, kind: s.kind === "other" ? "music" : s.kind, level, hit, bright: sample(s.brightness, at), pitch: sample(s.pitch, at), history, muted: mutes.has(s.id) };
    });
  };
}
