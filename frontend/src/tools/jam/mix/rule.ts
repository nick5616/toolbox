/** The fader's scale. The making-room rule is in blend.ts. */

/** 0.8 is "as recorded"; the top adds a little. */
export const dbOf = (f: number): number => (f <= 0.001 ? -60 : Math.max(-60, 40 * Math.log10(f / 0.8)));
export const faderOf = (db: number): number => (db <= -59.5 ? 0 : Math.max(0, Math.min(1, 0.8 * 10 ** (db / 40))));
