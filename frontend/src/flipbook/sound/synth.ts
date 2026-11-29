/**
 * The Flipbook sound synth (Phase 22 SPEC §5.5): pure math into a Float32Array
 * at 48 kHz mono. No WebAudio, no Math.random, so vitest can hash every sound.
 * Our own recipes (kit.ts); nothing here comes from any other product.
 */

export const SAMPLE_RATE = 48000;
/** Every kit sound is normalised to this peak (-3 dBFS). */
export const KIT_PEAK = 0.7;

export type Wave = "sine" | "square" | "tri" | "saw" | "noise";

export interface FilterSpec {
  type: "lp" | "hp" | "bp";
  /** Cutoff in Hz at the layer's start and end (exponential in between, over `dur`). */
  f0: number;
  f1?: number;
  q?: number;
}

/** One voice of a sound. Times are seconds. */
export interface Layer {
  wave: Wave;
  /** Start offset inside the sound. */
  at?: number;
  /** Length of the voice. */
  dur: number;
  /** Pitch at the start and end of the sweep (Hz). Ignored for noise. */
  f0?: number;
  f1?: number;
  /** Seconds the pitch takes to go from f0 to f1 (default dur). */
  sweep?: number;
  /** Shapes the sweep: u = (t / sweep)^curve (default 1). */
  curve?: number;
  /** Pitch vibrato: rate in Hz, depth in semitones. */
  vib?: { rate: number; depth: number };
  /** Linear attack in seconds (default 0.001). */
  attack?: number;
  /** Exponential decay time constant in seconds. */
  tau: number;
  gain?: number;
  filter?: FilterSpec;
  /** Amplitude tremolo: rate in Hz, depth 0..1. */
  trem?: { rate: number; depth: number };
}

export interface Recipe {
  /** Total length in seconds (≤ 2). */
  dur: number;
  layers: readonly Layer[];
  /** Seed of the noise generator. */
  seed: number;
}

/** A tiny seeded PRNG (mulberry32). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TWO_PI = Math.PI * 2;

function oscillator(wave: Exclude<Wave, "noise">, phase: number): number {
  const p = phase - Math.floor(phase);
  switch (wave) {
    case "sine":
      return Math.sin(TWO_PI * p);
    case "square":
      return p < 0.5 ? 1 : -1;
    case "saw":
      return 2 * p - 1;
    case "tri":
      return 4 * Math.abs(p - 0.5) - 1;
  }
}

/** Chamberlin state-variable filter, one sample at a time. */
class Svf {
  private low = 0;
  private band = 0;
  step(x: number, fc: number, q: number, type: FilterSpec["type"]): number {
    const f = 2 * Math.sin((Math.PI * Math.min(Math.max(fc, 20), 9000)) / SAMPLE_RATE);
    const damp = 1 / Math.max(0.3, q);
    this.low += f * this.band;
    const high = x - this.low - damp * this.band;
    this.band += f * high;
    return type === "lp" ? this.low : type === "hp" ? high : this.band * damp;
  }
}

function renderLayer(out: Float32Array, l: Layer, rng: () => number): void {
  const start = Math.round((l.at ?? 0) * SAMPLE_RATE);
  const n = Math.round(l.dur * SAMPLE_RATE);
  const attackN = Math.max(1, Math.round((l.attack ?? 0.001) * SAMPLE_RATE));
  const gain = l.gain ?? 1;
  const f0 = l.f0 ?? 440;
  const f1 = l.f1 ?? f0;
  const sweep = Math.max(1e-4, l.sweep ?? l.dur);
  const curve = l.curve ?? 1;
  const svf = l.filter ? new Svf() : null;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= out.length) break;
    const t = i / SAMPLE_RATE;
    let x: number;
    if (l.wave === "noise") {
      x = rng() * 2 - 1;
    } else {
      const u = Math.pow(Math.min(t / sweep, 1), curve);
      let f = f0 * Math.pow(f1 / f0, u);
      if (l.vib) f *= Math.pow(2, (l.vib.depth * Math.sin(TWO_PI * l.vib.rate * t)) / 12);
      phase += f / SAMPLE_RATE;
      x = oscillator(l.wave, phase);
    }
    if (svf && l.filter) {
      const fa = l.filter.f0;
      const fb = l.filter.f1 ?? fa;
      const fc = fa * Math.pow(fb / fa, Math.min(t / l.dur, 1));
      x = svf.step(x, fc, l.filter.q ?? 0.7, l.filter.type);
    }
    let env = Math.exp(-t / l.tau);
    if (i < attackN) env *= i / attackN;
    // 4 ms release at the end of the voice so nothing clicks.
    const relN = Math.round(0.004 * SAMPLE_RATE);
    if (n - i < relN) env *= (n - i) / relN;
    if (l.trem) env *= 1 - l.trem.depth * 0.5 * (1 - Math.cos(TWO_PI * l.trem.rate * t));
    out[idx] = (out[idx] as number) + x * env * gain;
  }
}

/** Renders a recipe: layers summed, then normalised to KIT_PEAK. */
export function renderRecipe(r: Recipe): Float32Array {
  const out = new Float32Array(Math.round(r.dur * SAMPLE_RATE));
  const rng = createRng(r.seed);
  for (const l of r.layers) renderLayer(out, l, rng);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i] as number));
  if (peak > 0) {
    const k = KIT_PEAK / peak;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) * k;
  }
  return out;
}
