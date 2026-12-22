/**
 * What a sound's body says, read from arrange.Body: the numbers the drawing
 * uses and the words the text alternative uses. Pure functions.
 */

/** arrange.Body (core/arrange/types.go). Arrays may be null when empty. */
export interface BodyData {
  version: number;
  durationMs: number;
  envelope: number[] | null;
  brightness: number[] | null;
  noise: number[] | null;
  pitch: number[] | null;
  low: number[] | null;
  high: number[] | null;
  onsets: number[] | null;
  strengths: number[] | null;
  gait: number[] | null;
  hue: number;
  bestMs: number;
  loudness: number;
  seed: number;
}

export interface Traits {
  silent: boolean;
  /** 0..1 means, weighted by loudness. */
  brightness: number;
  noise: number;
  low: number;
  high: number;
  /** Typical pitch 0..1, or -1 when the sound has none. */
  pitch: number;
  voiced: number;
  /** Onsets in the file. */
  hits: number;
  /** Places in a bar that are regularly hit (0 = no bar known). */
  perBar: number;
  /** Share of the file that stays loud. */
  sustain: number;
}

export function mean(a: number[], w?: number[]): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    const k = w ? (w[Math.min(w.length - 1, Math.floor((i * w.length) / a.length))] ?? 0) : 1;
    s += (a[i] ?? 0) * k;
    n += k;
  }
  return n > 0 ? s / n : 0;
}

export function traits(b: BodyData): Traits {
  const env = b.envelope ?? [];
  const silent = !env.some((v) => v > 0.001);
  const voicedPitch = (b.pitch ?? []).filter((v) => v >= 0).sort((a, c) => a - c);
  const voiced = b.pitch?.length ? voicedPitch.length / b.pitch.length : 0;
  return {
    silent,
    brightness: mean(b.brightness ?? [], env),
    noise: mean(b.noise ?? [], env),
    low: mean(b.low ?? [], env),
    high: mean(b.high ?? [], env),
    pitch: voiced >= 0.25 ? (voicedPitch[Math.floor(voicedPitch.length / 2)] ?? -1) : -1,
    voiced,
    hits: b.onsets?.length ?? 0,
    perBar: (b.gait ?? []).filter((v) => v > 0.2).length,
    sustain: env.length ? env.filter((v) => v > 0.6).length / env.length : 0,
  };
}

const COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"];

/** "Bright, noisy, eight hits a bar": what the picture shows, in words. */
export function describeBody(b: BodyData): string {
  const t = traits(b);
  if (t.silent) return "Silent";
  const colour = t.brightness < 0.14 ? "deep" : t.brightness < 0.34 ? "warm" : t.brightness < 0.56 ? "clear" : "bright";
  const grain = t.noise < 0.22 ? "smooth" : t.noise < 0.55 ? "grainy" : "noisy";
  const words = [colour, grain];
  if (t.pitch >= 0) words.push(t.pitch < 0.25 ? "low" : t.pitch < 0.55 ? "middle-pitched" : "high");
  const seconds = b.durationMs / 1000;
  const oneHit = t.hits <= 4 && seconds < 1.5;
  if (oneHit) words.push(t.sustain > 0.5 ? "one long hit" : "one hit");
  else if (t.sustain > 0.75 && t.perBar <= 5) words.push("held");
  else if (t.perBar > 0) words.push(`${COUNT[t.perBar]} ${t.perBar === 1 ? "hit" : "hits"} a bar`);
  else if (t.hits > 0) words.push(`${t.hits} ${t.hits === 1 ? "hit" : "hits"}`);
  words.push(seconds < 1.5 ? "very short" : seconds < 60 ? `${Math.round(seconds)} seconds` : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")} long`);
  const text = words.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
