/**
 * Dev-only counters for the flipbook engine (SPEC §5.3: "counted in a dev-only
 * stats overlay"). Cheap no-ops unless enabled; enabled by default only in dev
 * builds. The overlay subscribes and reads a snapshot. No clocks are read here:
 * callers pass the numbers they measured.
 */
export interface FlipStats {
  /** How many frames are decoded ahead of the playhead right now. */
  decodeAhead: number;
  /** Frames that weren't ready when their turn came (the previous one stayed). */
  droppedFrames: number;
  /** Pointer-event to pixels-on-screen of the last stroke segment, ms. */
  lastStrokeMs: number;
}

const ZERO: FlipStats = { decodeAhead: 0, droppedFrames: 0, lastStrokeMs: 0 };

let enabled: boolean = typeof import.meta !== "undefined" && Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
let stats: FlipStats = { ...ZERO };
const subs = new Set<(s: FlipStats) => void>();

function emit(next: FlipStats): void {
  stats = next;
  for (const fn of subs) fn(stats);
}

export function setStatsEnabled(on: boolean): void {
  enabled = on;
}
export function statsEnabled(): boolean {
  return enabled;
}
export function getStats(): FlipStats {
  return stats;
}
export function resetStats(): void {
  emit({ ...ZERO });
}
export function setDecodeAhead(n: number): void {
  if (!enabled || stats.decodeAhead === n) return;
  emit({ ...stats, decodeAhead: n });
}
export function noteDroppedFrame(): void {
  if (!enabled) return;
  emit({ ...stats, droppedFrames: stats.droppedFrames + 1 });
}
export function noteStrokeLatency(ms: number): void {
  if (!enabled) return;
  emit({ ...stats, lastStrokeMs: ms });
}
/** Calls fn with every change; returns the unsubscribe. The snapshot object is replaced on each change (stable between changes). */
export function subscribeStats(fn: (s: FlipStats) => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}
