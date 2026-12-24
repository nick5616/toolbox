export const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;
export const PITCH: Record<string, number> = { ...Object.fromEntries(NAMES.map((n, i) => [n, i])), Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10 };
