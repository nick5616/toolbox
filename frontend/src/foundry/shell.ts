/**
 * What the shell needs from Foundry without loading the tool: the "needs you" count for the sidebar entry. It reads
 * Foundry's status once (a cheap call) and then follows `foundry:status`; the tool's own view uses the same store.
 */
import { useEffect } from "react";
import { FoundryService } from "@/lib/api";
import { on } from "@/lib/events";
import { FOUNDRY_MODULE_ID, useFoundry } from "./state";

export { FOUNDRY_MODULE_ID };

let holders = 0;
let off: (() => void) | null = null;

/** Keeps the status in the Foundry store current while a shell component is mounted (reference counted). */
export function subscribeFoundryStatus(): () => void {
  if (holders++ === 0) {
    off = on("foundry:status", (st) => useFoundry.getState().setStatus(st));
    // Foundry may not be wired yet (a build without it, or the engine still starting): then there is simply no count.
    void FoundryService.Status()
      .then((st) => useFoundry.getState().setStatus(st))
      .catch(() => undefined);
  }
  return () => {
    if (--holders === 0 && off) {
      off();
      off = null;
    }
  };
}

/** How many Foundry items wait for you (gates and stuck items), for the sidebar. */
export function useFoundryNeedsYou(): number {
  useEffect(() => subscribeFoundryStatus(), []);
  return useFoundry((s) => s.status.needsYou);
}

/** Foundry's running agents and items waiting for you, for the job tray's line. */
export function useFoundryActivity(): { running: number; needsYou: number } {
  useEffect(() => subscribeFoundryStatus(), []);
  const running = useFoundry((s) => s.status.running);
  const needsYou = useFoundry((s) => s.status.needsYou);
  return { running, needsYou };
}
