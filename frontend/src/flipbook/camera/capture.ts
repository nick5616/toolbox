/**
 * The interval timer of Shoot mode (SPEC §1.5, §5.4). Shots land on a
 * wall-clock schedule (`setTimeout` chained from the target time, so the time
 * a capture takes never accumulates) and the schedule pauses while the window
 * is hidden: the shots that fell in the hidden time are not made up.
 */
import type { IntervalTimer } from "../api";

export interface IntervalDeps {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  doc?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
}

export const MAX_SHOTS = 999;

export function startInterval(
  everyS: number,
  max: number,
  onShot: () => Promise<void> | void,
  deps: IntervalDeps = {},
): IntervalTimer {
  const now = deps.now ?? (() => Date.now());
  const set = deps.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clear = deps.clearTimeout ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const doc = deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  const period = Math.max(1, Math.min(60, everyS)) * 1000;
  const limit = Math.max(1, Math.min(MAX_SHOTS, Math.floor(max)));

  let shots = 0;
  let stopped = false;
  let paused = false;
  let busy = false;
  let target = now() + period;
  let timer: unknown = null;

  function arm(): void {
    if (stopped || paused) return;
    timer = set(fire, Math.max(0, target - now()));
  }

  function fire(): void {
    timer = null;
    if (stopped || paused) return;
    shots++;
    // The next shot is measured from this one's target, not from when the capture ends.
    target += period;
    const last = shots >= limit;
    const run = async () => {
      busy = true;
      try {
        await onShot();
      } finally {
        busy = false;
        if (last) stop();
        else if (timer === null) arm();
      }
    };
    void run().catch(() => stop());
  }

  function onVisibility(): void {
    if (!doc || stopped) return;
    if (doc.visibilityState === "hidden") {
      paused = true;
      if (timer !== null) clear(timer);
      timer = null;
    } else if (paused) {
      paused = false;
      // Shots that fell in the hidden time are skipped: restart a full period from now.
      target = now() + period;
      if (!busy) arm();
    }
  }

  function stop(): void {
    stopped = true;
    if (timer !== null) clear(timer);
    timer = null;
    doc?.removeEventListener("visibilitychange", onVisibility);
  }

  doc?.addEventListener("visibilitychange", onVisibility);
  if (doc && doc.visibilityState === "hidden") {
    paused = true;
  } else {
    arm();
  }

  return {
    stop,
    get shots() {
      return shots;
    },
    remaining() {
      if (stopped) return 0;
      return Math.max(0, target - now());
    },
  };
}
