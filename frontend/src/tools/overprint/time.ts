/**
 * When each bar of a print is heard. Bars are all one length until a section
 * has a tempo of its own. The twin of legsOf in modules/overprint/tunes.go.
 */
import type { Print } from "./model";

export interface Leg {
  bar: number;
  bars: number;
  bpm: number;
  sec: number;
}

export interface Clock {
  legs: readonly Leg[];
  /** Seconds from the start to a bar. */
  at(bar: number): number;
  /** The bar at a second. */
  bar(sec: number): number;
  /** How long the print runs. */
  seconds: number;
}

type Timed = Pick<Print, "bpm" | "bars" | "sections"> & { tunes?: Print["tunes"] };

const GLIDE_STEPS = 8;

export function legsOf(p: Timed): Leg[] {
  const base = p.bpm || 120;
  const secs = [...p.sections].sort((a, b) => a.bar - b.bar);
  const end = Math.max(p.bars, ...secs.map((s) => s.bar + s.bars), 0);
  const tune = (i: number) => p.tunes?.find((t) => t.section === secs[i]?.id);
  const own = (i: number) => {
    const v = tune(i)?.bpm ?? 0;
    return v >= 40 && v <= 260 ? v : base;
  };
  const out: Leg[] = [];
  const add = (bar: number, bars: number, bpm: number) => {
    if (bars <= 1e-9) return;
    const last = out[out.length - 1];
    if (last && Math.abs(last.bpm - bpm) < 1e-9) last.bars = bar + bars - last.bar;
    else out.push({ bar, bars, bpm, sec: 0 });
  };
  let at = 0;
  secs.forEach((s, i) => {
    if (s.bar > at + 1e-9) add(at, s.bar - at, base);
    const from = Math.max(at, s.bar);
    const bars = s.bar + s.bars - from;
    if (bars <= 1e-9) return;
    const a = own(i === 0 ? 0 : i - 1);
    const z = own(i === secs.length - 1 ? i : i + 1);
    if (tune(i)?.glide && Math.abs(a - z) > 0.01) {
      const n = Math.min(GLIDE_STEPS, Math.max(1, Math.round(bars)));
      for (let k = 0; k < n; k++) add(from + (bars * k) / n, bars / n, Math.round(a * (z / a) ** ((k + 0.5) / n) * 100) / 100);
    } else {
      const next = tune(i + 1);
      const v = own(i);
      const lean = next && !next.glide && i + 1 < secs.length && Math.abs(v - z) > 0.01 ? Math.min(bars, Math.max(0, next.ease ?? 0)) : 0;
      add(from, bars - lean, v);
      const n = Math.min(GLIDE_STEPS, Math.max(1, Math.round(lean)));
      for (let k = 0; lean > 0 && k < n; k++) add(from + bars - lean + (lean * k) / n, lean / n, Math.round(v * (z / v) ** ((k + 0.5) / n) * 100) / 100);
    }
    at = from + bars;
  });
  if (end > at + 1e-9) add(at, end - at, base);
  if (!out.length) out.push({ bar: 0, bars: Math.max(1, end), bpm: base, sec: 0 });
  let sec = 0;
  for (const l of out) {
    l.sec = sec;
    sec += (l.bars * 240) / l.bpm;
  }
  return out;
}

export function clockFor(p: Timed): Clock {
  const legs = legsOf(p);
  const find = (ok: (l: Leg) => boolean) => {
    let l = legs[0]!;
    for (const x of legs) if (ok(x)) l = x;
      else break;
    return l;
  };
  const at = (bar: number) => {
    const l = find((x) => x.bar <= bar + 1e-9);
    return l.sec + ((bar - l.bar) * 240) / l.bpm;
  };
  const last = legs[legs.length - 1]!;
  return {
    legs,
    at,
    bar: (sec) => {
      const l = find((x) => x.sec <= sec + 1e-9);
      return l.bar + ((sec - l.sec) * l.bpm) / 240;
    },
    seconds: at(last.bar + last.bars),
  };
}

const kept = new WeakMap<object, Clock>();

/** A print's clock; asked again for the same print it costs nothing. */
export function clockOf(p: Timed): Clock {
  let c = kept.get(p);
  if (!c) kept.set(p, (c = clockFor(p)));
  return c;
}
