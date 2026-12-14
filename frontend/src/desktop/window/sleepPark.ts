/**
 * Undo history across sleep (Phase 28 §4.7). A window that falls asleep
 * unmounts its tool; the history the tool registered with
 * `lib/parkedHistory.ts` is parked first (a sleep park, adopted up to 7 days
 * later) so the woken tool can adopt it when it reopens its document.
 */
import { parkForSleep as parkHistoryForSleep } from "@/lib/parkedHistory";
import type { AppId } from "../types";

/** Parks every history that belongs to `app`. Best effort: never throws. */
export async function parkForSleep(app: AppId): Promise<void> {
  try {
    await parkHistoryForSleep(app);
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
