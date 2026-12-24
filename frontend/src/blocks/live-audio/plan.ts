/** What a plan reads around a place, worked out without a mixer (before the audio thread has the plan). */
import { makeClip, wantClip } from "./sources";
import type { Wanted } from "./store";
import { PIECE_FRAMES, type PcmBuffer, type SoundPlan } from "./types";

export function planWants(plan: SoundPlan, sec: number, ahead: number): Wanted[] {
  const bufs = new Map<string, PcmBuffer>(
    plan.buffers.map((b) => [b.id, { id: b.path, sampleRate: 48000, frames: 1e12, channels: [], pieces: [], hop: PIECE_FRAMES, nch: 2 }]),
  );
  const out: Wanted[] = [];
  for (const l of plan.lanes)
    for (const c of l.clips ?? []) {
      const buf = bufs.get(c.buffer);
      if (buf && c.sec > 0) wantClip(makeClip(c, buf, plan.seconds), sec, sec + ahead, 0, (b, k, u) => out.push([b.id, k, u]));
    }
  return out;
}
