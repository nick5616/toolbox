/**
 * The stand-in's making-room rule, and the fader's scale. The real rule is
 * mix/blend.ts; this one only has to be believable until it is there.
 */
import type { Pull } from "./types";

/** 0.8 is "as recorded"; the top adds a little. */
export const dbOf = (f: number): number => (f <= 0.001 ? -60 : Math.max(-60, 40 * Math.log10(f / 0.8)));
export const faderOf = (db: number): number => (db <= -59.5 ? 0 : Math.max(0, Math.min(1, 0.8 * 10 ** (db / 40))));

export interface RuleStream {
  id: string;
  name: string;
  fader: number;
  muted: boolean;
}

export interface RuleStem {
  id: string;
  stream: string;
  role: string;
}

const family = (role: string) => (role.includes("vocal") ? "voice" : role === "drums" ? "drums" : role === "bass" ? "bass" : "music");
const CLASH = { voice: -16, bass: -12, drums: -9, music: -3 } as const;
const WORD = { voice: "Vocals", bass: "bass", drums: "drums", music: "music" } as const;

/**
 * `raised`: the streams she slid up, latest first. A stream gives way to every
 * one raised more recently than it, by how high that one now stands.
 */
export function makeRoom(streams: readonly RuleStream[], stems: readonly RuleStem[], raised: readonly string[], held: ReadonlySet<string>): { pulls: Record<string, Pull>; heard: Record<string, number> } {
  const pulls: Record<string, Pull> = {};
  const heard: Record<string, number> = {};
  const rank = (id: string) => {
    const i = raised.indexOf(id);
    return i < 0 ? raised.length : i;
  };
  for (const s of streams) {
    const mine = stems.filter((x) => x.stream === s.id);
    const leads = streams
      .filter((l) => l.id !== s.id && !l.muted && rank(l.id) < rank(s.id))
      .map((l) => ({ l, w: Math.max(0, Math.min(1, (l.fader - 0.3) / 0.65)), has: new Set(stems.filter((x) => x.stream === l.id).map((x) => family(x.role))) }))
      .filter((x) => x.w > 0.01);
    let total = 0;
    for (const stem of mine) {
      if (held.has(s.id) || held.has(stem.id) || !leads.length) continue;
      const kind = family(stem.role);
      let keep = 1;
      let extra = 0;
      let low = 0;
      let top = leads[0]!;
      let clash: (typeof leads)[number] | null = null;
      for (const x of leads) {
        keep *= 1 - 0.55 * x.w * x.w;
        if (x.w > top.w) top = x;
        if (x.has.has(kind) && CLASH[kind] * x.w < extra) {
          extra = CLASH[kind] * x.w;
          clash = x;
          if (kind === "bass") low = x.w;
        }
      }
      const db = Math.max(-36, 10 * Math.log10(keep) + extra);
      total += db;
      if (db > -0.6) continue;
      const why = !clash ? `sits back under ${top.l.name}` : kind === "bass" ? `bass out of ${clash.l.name}'s way` : `makes room for ${WORD[kind]} · ${clash.l.name}`;
      pulls[stem.id] = { db: Math.round(db * 2) / 2, low, why };
    }
    heard[s.id] = s.muted ? 0 : total < -0.5 ? faderOf(dbOf(s.fader) + total / mine.length) : s.fader;
  }
  return { pulls, heard };
}
