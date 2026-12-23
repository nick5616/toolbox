/** One brush stroke becomes the horizon: length, height and how dense. */
import type { Point } from "./model";

export interface Sample {
  /** Song bar under the brush. */
  bar: number;
  /** 0 at the water, 1 at the top of the silk. */
  height: number;
  /** ms since the stroke began. */
  t: number;
  /** Pen pressure 0..1; 0.5 from a mouse, which has none. */
  pressure: number;
}

export const STEP = 4;
export const MIN_BARS = 8;
export const MAX_BARS = 512;

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));

/** A pen presses; a mouse lingers. Either way, more means denser. */
function densities(samples: Sample[]): number[] {
  const pen = samples.some((s) => s.pressure > 0 && Math.abs(s.pressure - 0.5) > 0.02);
  if (pen) return samples.map((s) => clamp(s.pressure * 1.25 - 0.1));
  return samples.map((_, i) => {
    const a = samples[Math.max(0, i - 3)] as Sample;
    const b = samples[Math.min(samples.length - 1, i + 3)] as Sample;
    const speed = Math.abs(b.bar - a.bar) / Math.max(1, b.t - a.t); // bars per ms
    // about 64 bars a second reads as sparse, a slow crawl as packed
    return clamp(1 - speed / 0.07, 0.05, 0.95);
  });
}

/** Points every four bars from the start to the end of the stroke; null if it was only a dab. */
export function horizonFrom(samples: Sample[]): Point[] | null {
  // keep only the part that moves forward: the brush doesn't go back in time
  const forward: Sample[] = [];
  for (const s of samples) if (!forward.length || s.bar > (forward[forward.length - 1] as Sample).bar) forward.push(s);
  if (forward.length < 2) return null;
  const last = (forward[forward.length - 1] as Sample).bar;
  if (last - (forward[0] as Sample).bar < 6) return null;
  const length = clamp(Math.round(last / STEP) * STEP, MIN_BARS, MAX_BARS);
  const dens = densities(forward);
  const at = (bar: number): [number, number] => {
    let h = 0;
    let d = 0;
    let n = 0;
    for (let i = 0; i < forward.length; i++) {
      if (Math.abs((forward[i] as Sample).bar - bar) <= STEP / 2) {
        h += (forward[i] as Sample).height;
        d += dens[i] as number;
        n++;
      }
    }
    if (n) return [h / n, d / n];
    let j = forward.findIndex((s) => s.bar >= bar);
    if (j < 0) j = forward.length - 1;
    const b = forward[j] as Sample;
    const a = forward[Math.max(0, j - 1)] as Sample;
    const t = b.bar > a.bar ? clamp((bar - a.bar) / (b.bar - a.bar)) : 1;
    return [a.height + (b.height - a.height) * t, (dens[Math.max(0, j - 1)] as number) * (1 - t) + (dens[j] as number) * t];
  };
  const out: Point[] = [];
  for (let bar = 0; bar <= length; bar += STEP) {
    const [height, density] = at(Math.min(bar, last));
    out.push({ bar, height: Math.round(clamp(height) * 1000) / 1000, density: Math.round(clamp(density) * 1000) / 1000 });
  }
  return out;
}
