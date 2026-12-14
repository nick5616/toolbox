/** Narrow store reads for the taskbar: a button re-renders only for what it shows. */
import { useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { JobStatus, type LibraryProject } from "@/lib/api";
import { FOUNDRY_MODULE_ID, useFoundryNeedsYou } from "@/foundry/shell";
import { useJobs, type JobView } from "@/state/jobs";
import { useLibrary, type OutputView } from "@/state/library";
import { useNeedsYou } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import type { WindowId } from "../types";
import { jobWindowId, windowJobs, type WindowJobs } from "./model";

const ACTIVE = [JobStatus.JobQueued, JobStatus.JobRunning] as const;

/** Active job count and aggregate fill of one window's app (primitives: only real changes re-render). */
export function useWindowJobs(id: WindowId): WindowJobs {
  const active = useJobs((s) => windowJobs(Object.values(s.byId), id, ACTIVE).active);
  const fill = useJobs((s) => windowJobs(Object.values(s.byId), id, ACTIVE).fill);
  return useMemo(() => ({ active, fill }), [active, fill]);
}

/** The window's active (queued/running) jobs, oldest first (the preview card's list). */
export function useWindowActiveJobs(id: WindowId): JobView[] {
  const list = useJobs(useShallow((s) => Object.values(s.byId).filter((j) => !j.quiet && ACTIVE.includes(j.status as never) && jobWindowId(j.moduleId) === id)));
  return useMemo(() => [...list].sort((a, b) => a.createdAt - b.createdAt), [list]);
}

/** Failed, unseen job ids per window (quiet jobs never count). */
export function useUnseenFailed(): Record<WindowId, string[]> {
  const failed = useJobs(useShallow((s) => Object.values(s.byId).filter((j) => j.status === JobStatus.JobFailed && !j.quiet).map((j) => `${jobWindowId(j.moduleId)}\u0000${j.id}`)));
  const seen = useUI((s) => s.seenFailed);
  return useMemo(() => {
    const out: Record<WindowId, string[]> = {};
    for (const key of failed) {
      const [win, id] = key.split("\u0000") as [string, string];
      if (seen.includes(id)) continue;
      (out[win] ??= []).push(id);
    }
    return out;
  }, [failed, seen]);
}

/** Every failed job id of a window (seen or not): what focusing the window marks as seen. */
export function failedIdsOf(win: WindowId): string[] {
  return Object.values(useJobs.getState().byId)
    .filter((j) => j.status === JobStatus.JobFailed && !j.quiet && jobWindowId(j.moduleId) === win)
    .map((j) => j.id);
}

/** Numeric badges (things waiting for you) by window id: Pipelines cells, Foundry items. */
export function useNeedsBadges(): Record<WindowId, number> {
  const pipelines = useNeedsYou().length;
  const foundry = useFoundryNeedsYou();
  return useMemo(() => ({ pipelines, [FOUNDRY_MODULE_ID]: foundry }), [pipelines, foundry]);
}

/** Marks the focused window's failures as seen: its red dot clears when you look at the app. */
export function useClearFailedOnFocus(focused: WindowId | null, failed: Record<WindowId, string[]>): void {
  const ids = focused ? failed[focused] : undefined;
  useEffect(() => {
    if (ids && ids.length > 0) useUI.getState().markFailedSeen(ids);
  }, [ids]);
}

/** The app's newest results (from the shared recent list), for the preview card and the jump list. */
export function useWindowResults(id: WindowId, n: number): OutputView[] {
  const items = useLibrary((s) => s.items);
  return useMemo(() => items.filter((o) => !o.missing && jobWindowId(o.moduleId) === id).slice(0, n), [items, id, n]);
}

/** The app's most recently saved projects (`LibraryService.Places`, loaded on demand). */
export function useWindowProjects(id: WindowId, n: number, load: boolean): LibraryProject[] {
  const places = useLibrary((s) => s.places);
  useEffect(() => {
    if (load && !useLibrary.getState().places) void useLibrary.getState().loadPlaces().catch(() => undefined);
  }, [load]);
  return useMemo(
    () =>
      (places?.projects ?? [])
        .filter((p) => jobWindowId(p.moduleId) === id)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, n),
    [places, id, n],
  );
}
