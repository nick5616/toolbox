/** True in the popped-out Stage window: it mirrors the host and never saves or edits (SPEC §4.3). */
import { currentWindow } from "@/lib/windows";

export function isStageReplica(): boolean {
  const w = currentWindow();
  return w.kind === "part" && w.part.startsWith("flipbook.");
}
