/**
 * Flipbook time (SPEC §2.5): a mirror of `modules/flipbook/timing.go`; both
 * read `core/testdata/flipbook-timing.json`. One tick is 1000 / FPS ms; frame i
 * starts at the sum of the holds before it; the animation is the sum of all
 * holds. Pure functions, no clocks.
 */

export const MIN_GIF_DELAY_CS = 2;

export function totalTicks(holds: readonly number[]): number {
  let n = 0;
  for (const h of holds) n += h;
  return n;
}

export function startTicks(holds: readonly number[]): number[] {
  const out: number[] = [];
  let n = 0;
  for (const h of holds) {
    out.push(n);
    n += h;
  }
  return out;
}

const ticksToMs = (ticks: number, fps: number): number => (ticks * 1000) / fps;

/** Each frame's start in milliseconds. */
export function frameStartsMs(holds: readonly number[], fps: number): number[] {
  return startTicks(holds).map((t) => ticksToMs(t, fps));
}

/** The animation's length in milliseconds. */
export function totalMs(holds: readonly number[], fps: number): number {
  return ticksToMs(totalTicks(holds), fps);
}

/**
 * The frame showing at `ms` (integer): frame i covers [start_i, start_i + hold_i).
 * Before 0 gives frame 0; at or past the end gives the last frame. Integer
 * arithmetic, so boundaries are exact.
 */
export function frameAtMs(holds: readonly number[], fps: number, ms: number): number {
  if (holds.length === 0 || ms <= 0) return 0;
  let n = 0;
  for (let i = 0; i < holds.length; i++) {
    n += holds[i] as number;
    if (n * 1000 > ms * fps) return i;
  }
  return holds.length - 1;
}

/** The MP4 output rate: the smallest multiple of fps that is at least 24. */
export function mp4Rate(fps: number): number {
  if (fps < 1) return 24;
  return Math.ceil(24 / fps) * fps;
}

/** How many MP4 frames one tick lasts. */
export function outputFramesPerTick(fps: number): number {
  return mp4Rate(fps) / fps;
}

/** round(ticks × 100 / fps), halves up, in integers. */
const roundCs = (ticks: number, fps: number): number => Math.floor((2 * ticks * 100 + fps) / (2 * fps));

/**
 * GIF delays in centiseconds with cumulative rounding (delay_i = round(end_i) -
 * round(start_i)), each raised to at least 2 (browsers clamp shorter ones).
 */
export function gifDelaysCs(holds: readonly number[], fps: number): number[] {
  const out: number[] = [];
  let n = 0;
  for (const h of holds) {
    out.push(Math.max(MIN_GIF_DELAY_CS, roundCs(n + h, fps) - roundCs(n, fps)));
    n += h;
  }
  return out;
}

/**
 * Cue times in ms for each loop in turn and each cue in order: its frame's
 * start plus loop × the animation's length. `cueFrames` are frame indexes
 * (out-of-range ones are skipped). Cues repeat on every loop.
 */
export function cueTimesMs(holds: readonly number[], fps: number, cueFrames: readonly number[], loops: number): number[] {
  const starts = frameStartsMs(holds, fps);
  const total = totalMs(holds, fps);
  const out: number[] = [];
  for (let l = 0; l < Math.max(1, loops); l++) {
    for (const f of cueFrames) {
      const s = starts[f];
      if (f < 0 || s === undefined) continue;
      out.push(s + l * total);
    }
  }
  return out;
}
