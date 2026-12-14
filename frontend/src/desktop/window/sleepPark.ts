/**
 * Undo history across sleep (Phase 28 §4.7). A window that falls asleep
 * unmounts its tool; the history the tool registered with
 * `lib/parkedHistory.ts` is parked first so the woken tool can adopt it.
 *
 * NOTE (reported to the architect): `parkedHistory` only adopts a park younger
 * than `PARK_MAX_AGE_MS` (60 s), which is right for pop-outs and too short for
 * a window that sleeps for an hour. Until `lib/parkedHistory.ts` offers a
 * no-limit park for sleep, this wraps the pop-out park, so history survives
 * a sleep that ends within a minute and is dropped (never wrong) after that.
 */
import { parkForPopOut } from "@/lib/parkedHistory";
import type { AppId } from "../types";

/** Parks every history that belongs to `app`. Best effort: never throws. */
export async function parkForSleep(app: AppId): Promise<void> {
  try {
    await parkForPopOut(app);
  } catch {
    /* losing undo steps must never stop a window from sleeping */
  }
}

/**
 * Nothing to take here: the tool adopts its own history when it reopens its
 * document (`adoptParkedHistory`). Kept as the seam for the lib change above.
 */
export function takeSleepPark(app: AppId): void {
  void app;
}
