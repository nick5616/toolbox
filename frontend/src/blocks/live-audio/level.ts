/** How loud each lane will come out at a timeline second: what a picture needs to be honest, no audio. */
import { dbToGain } from "../dsp/lib/math";
import { curveAt } from "./sources";
import type { SoundPlan } from "./types";

const HALF_PI = Math.PI / 2;
const gain = (db: number) => (db <= -60 ? 0 : dbToGain(Math.min(24, db)));

/**
 * Linear gain by lane id: clip envelope and fades × lane gain × side, with the
 * plan's gain, mute, solo and crossfader events up to `sec`. 0 = silent there.
 * Ducking and what effects do to the level are not counted.
 */
export function level(plan: SoundPlan, sec: number): Map<string, number> {
  const at = new Map<string, number>(); // "target control" → value
  for (const e of plan.events ?? []) if (e.sec <= sec) at.set(`${e.target} ${e.control}`, e.value);
  const read = (target: string, control: string, fallback: number) => at.get(`${target} ${control}`) ?? fallback;
  const targets = [...plan.lanes.map((l) => l.id), ...plan.lanes.map((l) => l.side).filter(Boolean)];
  const soloed = new Set(targets.filter((t) => read(t, "solo", 0) >= 0.5));
  const x = Math.min(1, Math.max(-1, read("master", "xfade", 0)));
  const master = read("master", "mute", 0) >= 0.5 ? 0 : gain(read("master", "gain", 0));
  const out = new Map<string, number>();
  for (const l of plan.lanes) {
    let clips = 0;
    for (const c of l.clips ?? []) {
      const local = sec - c.atSec;
      if (local < 0 || local >= c.sec) continue;
      let g = c.env?.length ? curveAt(c.env, local) : 1;
      if (c.fadeIn > 0 && local < c.fadeIn) g *= Math.sin((local / c.fadeIn) * HALF_PI);
      if (c.fadeOut > 0 && c.sec - local < c.fadeOut) g *= Math.sin(((c.sec - local) / c.fadeOut) * HALF_PI);
      clips = Math.max(clips, g);
    }
    let g = clips * gain(read(l.id, "gain", l.gainDb)) * master;
    if (read(l.id, "mute", 0) >= 0.5 || (soloed.size && !soloed.has(l.id) && !soloed.has(l.side))) g = 0;
    if (l.side) g *= read(l.side, "mute", 0) >= 0.5 ? 0 : gain(read(l.side, "gain", 0));
    if (l.side === "a" && x > 0) g *= Math.cos(x * HALF_PI);
    if (l.side === "b" && x < 0) g *= Math.cos(-x * HALF_PI);
    out.set(l.id, g < 1e-6 ? 0 : g);
  }
  return out;
}
