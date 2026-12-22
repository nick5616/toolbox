/** Note values for tempo-synced effects. */
export const DIVISIONS = ["1/16", "1/12", "1/8", "1/6", "3/16", "1/4", "1/3", "3/8", "1/2", "3/4", "1/1", "2/1", "4/1"] as const;
const BEATS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1, 4 / 3, 1.5, 2, 3, 4, 8, 16];

/** Length in beats of a choice (4 beats to the bar, so 1/4 = one beat). */
export const divisionBeats = (choice: number): number => BEATS[Math.max(0, Math.min(BEATS.length - 1, Math.round(choice)))]!;

export const divisionSec = (choice: number, bpm: number): number => (divisionBeats(choice) * 60) / Math.max(20, bpm);
