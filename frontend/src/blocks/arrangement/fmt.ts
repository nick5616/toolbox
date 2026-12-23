/**
 * How bars, tempo, level and keys are written and typed.
 *
 * A position is "bar.beat.sixteenth", counted from 1 ("9", "9.3", "9.3.2.5").
 * A length is "bars.beats.sixteenths", counted from 0 ("4", "1.2", "0.0.3").
 */

export const barSeconds = (bpm: number): number => 240 / (bpm > 0 ? bpm : 120);
export const barToSec = (bar: number, bpm: number): number => bar * barSeconds(bpm);
export const secToBar = (sec: number, bpm: number): number => sec / barSeconds(bpm);

const round = (v: number, places: number): number => {
  const k = 10 ** places;
  return Math.round(v * k) / k;
};

/** [bars, beats, sixteenths] of a non-negative number of bars. */
function parts(bars: number): [number, number, number] {
  const six = round(Math.abs(bars) * 16, 3);
  const b = Math.floor(six / 16);
  const beat = Math.floor((six - b * 16) / 4);
  return [b, beat, round(six - b * 16 - beat * 4, 3)];
}

/** "9", "9.3", "9.3.2": only as far as needed. `full` always gives three places. */
export function formatPosition(bar: number, full = false): string {
  const sign = bar < -1e-9 ? "-" : "";
  const [b, beat, six] = parts(bar);
  if (!full && six === 0) return beat === 0 ? `${sign}${b + 1}` : `${sign}${b + 1}.${beat + 1}`;
  return `${sign}${b + 1}.${beat + 1}.${six + 1}`;
}

export function formatLength(bars: number): string {
  const sign = bars < -1e-9 ? "-" : "";
  const [b, beat, six] = parts(bars);
  if (six === 0) return beat === 0 ? `${sign}${b}` : `${sign}${b}.${beat}`;
  return `${sign}${b}.${beat}.${six}`;
}

/** "4 bars", "1 bar 2 beats". */
export function spokenLength(bars: number): string {
  const [b, beat, six] = parts(bars);
  const say = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
  const out = [b ? say(b, "bar") : "", beat ? say(beat, "beat") : "", six ? say(six, "sixteenth") : ""].filter(Boolean).join(" ");
  return out || "0 bars";
}

function numbers(text: string): number[] | null {
  const m = /^(\d+)(?:[.: ](\d+)(?:[.: ](\d+(?:[.,]\d+)?))?)?$/.exec(text.trim());
  if (!m) return null;
  return [Number(m[1]), m[2] === undefined ? NaN : Number(m[2]), m[3] === undefined ? NaN : Number(m[3].replace(",", "."))];
}

/** A typed position, or null. */
export function parsePosition(text: string): number | null {
  const n = numbers(text);
  if (!n) return null;
  const [b, beat, six] = n as [number, number, number];
  if (b < 1 || beat < 1 || six < 1) return null;
  return b - 1 + (Number.isNaN(beat) ? 0 : (beat - 1) / 4) + (Number.isNaN(six) ? 0 : (six - 1) / 16);
}

/** A typed length, or null. Also takes "1/2" (of a bar), "3 beats" and "-" in front. */
export function parseLength(text: string): number | null {
  let t = text.trim();
  const sign = t.startsWith("-") ? -1 : 1;
  t = t.replace(/^[+-]\s*/, "");
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) return Number(frac[2]) ? (sign * Number(frac[1])) / Number(frac[2]) : null;
  const beats = /^(\d+(?:\.\d+)?)\s*(?:b|beats?)$/i.exec(t);
  if (beats) return (sign * Number(beats[1])) / 4;
  const n = numbers(t.replace(/\s*bars?$/i, ""));
  if (!n) return null;
  const [b, beat, six] = n as [number, number, number];
  return sign * (b + (Number.isNaN(beat) ? 0 : beat / 4) + (Number.isNaN(six) ? 0 : six / 16));
}

/** A typed plain number ("−3,5 dB", "+2"), or null. */
export function parseNumber(text: string): number | null {
  const m = /^\s*([+\-−]?)\s*(\d*(?:[.,]\d+)?)\s*[a-z%×]*\s*$/i.exec(text);
  if (!m || !m[2]) return null;
  const v = Number(m[2].replace(",", "."));
  return Number.isFinite(v) ? (m[1] && m[1] !== "+" ? -v : v) : null;
}

export const formatDb = (db: number): string => `${db > 0 ? "+" : ""}${round(db, 1)} dB`;
export const formatSemitones = (st: number): string => `${st > 0 ? "+" : ""}${round(st, 2)} st`;
export const formatBpm = (bpm: number): string => `${round(bpm, 2)}`;
export function formatTime(sec: number): string {
  const s = Math.max(0, round(sec, 1));
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

export const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;
/** The spellings core/arrange reads ("D minor"). */
export const KEY_TONICS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
export const KEYS: ReadonlyArray<{ value: string; label: string }> = (["major", "minor"] as const).flatMap((mode) =>
  KEY_TONICS.map((t, i) => ({ value: `${t} ${mode}`, label: `${NOTE_NAMES[i]} ${mode}` })),
);

/** Any spelling of a key ("Db minor", "c#m") as the value in KEYS, or "". */
export function normaliseKey(key: string): string {
  const m = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(m|min|minor|maj|major)?\s*$/.exec(key);
  if (!m) return "";
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const acc = m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? -1 : 0;
  const pc = ((base[m[1]!.toUpperCase()]! + acc) % 12 + 12) % 12;
  const minor = m[3] === "m" || m[3] === "min" || m[3] === "minor";
  return `${KEY_TONICS[pc]} ${minor ? "minor" : "major"}`;
}
