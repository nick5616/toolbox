/** Geode's chords and how eight crystals are voiced from one. */

export const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;
export const CHORD_KINDS = ["Major", "Minor", "Major 7", "Minor 9", "Sus 4", "Add 9", "Whole tone", "Fifths"] as const;
const SHAPES: readonly (readonly number[])[] = [
  [0, 4, 7],
  [0, 3, 7],
  [0, 4, 7, 11],
  [0, 3, 7, 10, 14],
  [0, 5, 7],
  [0, 4, 7, 14],
  [0, 4, 8, 10, 14],
  [0, 7],
];

/** The notes of a held chord: `root` 0..11 (C..B), `kind` an index into CHORD_KINDS. */
export function heldChord(root: number, kind: number): number[] {
  const shape = SHAPES[kind] ?? SHAPES[0]!;
  return shape.map((s) => 48 + root + s);
}

export const CRYSTALS = 8;

/**
 * Spreads a chord over the eight crystals, low to high: the root an octave down,
 * then chord tones climbing. Writes MIDI notes into `out` (allocation-free).
 */
export function voice(chord: readonly number[], out: Float32Array, scratch: Int32Array): void {
  let n = 0;
  // Distinct pitch classes above the first note (the root as given), ascending.
  const root = chord[0] ?? 50;
  for (let i = 0; i < chord.length && n < scratch.length; i++) {
    const rel = (((chord[i]! - root) % 12) + 12) % 12;
    let j = 0;
    while (j < n && scratch[j]! !== rel) j++;
    if (j === n) {
      let k = n++;
      while (k > 0 && scratch[k - 1]! > rel) {
        scratch[k] = scratch[k - 1]!;
        k--;
      }
      scratch[k] = rel;
    }
  }
  if (n === 0) {
    scratch[0] = 0;
    n = 1;
  }
  const base = 48 + ((((root % 12) + 12) % 12) as number);
  out[0] = base - 12;
  for (let c = 1; c < CRYSTALS; c++) {
    const i = c - 1;
    out[c] = base + scratch[i % n]! + 12 * Math.floor(i / n);
    while (out[c]! > 88) out[c] = out[c]! - 12;
  }
}
