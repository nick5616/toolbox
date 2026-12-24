/** Where a rewind lands and how long the record takes to stop. Pure; the board does it (store.ts). */

export interface BackInput {
  /** The session's clock, seconds. */
  now: number;
  tempoBpm: number;
  /** Where the song in front is in itself, seconds on the session's clock. */
  here: number;
  /** One of its bars on the session's clock (0 = its beat isn't known). */
  songBarSec: number;
  /** Bars of the song where a part starts. */
  sections: readonly number[];
}

export interface Back {
  /** When everything starts again: a beat, about half a bar from now. */
  at: number;
  /** Seconds every song goes back at that moment, whole beats. */
  back: number;
  /** How long the brake takes: it is silent as the music starts again. */
  brakeSec: number;
}

/** Bars gone back when a song has no parts to go by. */
const WITHOUT_PARTS = 8;

export function backPlan(i: BackInput): Back {
  const beat = 60 / i.tempoBpm;
  const at = Math.ceil((i.now + 2 * beat) / beat - 1e-6) * beat;
  const part = i.songBarSec > 0 ? [...i.sections].sort((a, b) => b - a).find((bar) => bar * i.songBarSec <= i.here + 1e-6) : undefined;
  const to = part !== undefined ? part * i.songBarSec : (Math.floor(i.here / (4 * beat)) - WITHOUT_PARTS) * 4 * beat;
  const back = Math.round((i.here + (at - i.now) - to) / beat) * beat;
  return { at, back, brakeSec: Math.max(0.05, (at - i.now) * 0.88) };
}
