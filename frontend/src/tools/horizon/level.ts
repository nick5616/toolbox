/** Rides the finished plan up to a sensible level, eight bars at a time (Go: Level). */
import type { SoundPlan } from "@/blocks/live-audio/types";

export function ride(plan: SoundPlan, db: readonly number[], barSec: number): void {
  if (!db.length) return;
  const span = 8 * barSec;
  const at = (sec: number) => 10 ** ((db[Math.max(0, Math.min(db.length - 1, Math.floor(sec / span + 1e-6)))] ?? 0) / 20);
  for (const lane of plan.lanes) {
    for (const c of lane.clips ?? []) {
      const own = c.env ?? [];
      const was = (t: number) => {
        if (!own.length) return 1;
        const i = own.findIndex((p) => p.sec > t);
        if (i === 0) return own[0]!.v;
        if (i < 0) return own[own.length - 1]!.v;
        const a = own[i - 1]!;
        const z = own[i]!;
        return a.v + ((z.v - a.v) * (t - a.sec)) / Math.max(1e-6, z.sec - a.sec);
      };
      const times = new Set([0, c.sec, ...own.map((p) => p.sec)]);
      for (let k = Math.ceil((c.atSec - 0.2) / span); k * span < c.atSec + c.sec + 0.2; k++)
        for (const t of [k * span - 0.15 - c.atSec, k * span + 0.15 - c.atSec]) if (t > 0 && t < c.sec) times.add(t);
      c.env = [...times].sort((a, b) => a - b).map((sec) => ({ sec, v: was(sec) * at(c.atSec + sec) }));
    }
  }
}
