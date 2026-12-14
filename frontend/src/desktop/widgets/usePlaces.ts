/**
 * Projects for the widgets (Pick up again, Needs you). They come from the
 * Library store's `places`; there is no projects event, so they reload when a
 * new output arrives (`library:added` updates the store's items) and when the
 * window is shown again, at most once a second, never on a timer.
 */
import { useEffect } from "react";
import type { LibraryProject } from "@/lib/api";
import { useLibrary } from "@/state/library";

const MIN_GAP_MS = 1000;
let last = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Asks the Library store to reload places, coalescing calls to one per second. */
export function requestPlaces(now: number = Date.now()): void {
  const wait = last + MIN_GAP_MS - now;
  if (wait <= 0) {
    last = now;
    void useLibrary.getState().loadPlaces().catch(() => undefined);
    return;
  }
  if (timer === undefined) {
    timer = setTimeout(() => {
      timer = undefined;
      requestPlaces();
    }, wait);
  }
}

/** Test seam: forget the throttle. */
export function resetPlacesThrottle(): void {
  last = 0;
  clearTimeout(timer);
  timer = undefined;
}

const NONE: LibraryProject[] = [];

/** The saved projects, newest first (the store's order is not relied on). */
export function usePlacesProjects(): LibraryProject[] {
  const projects = useLibrary((s) => s.places?.projects ?? null);
  const items = useLibrary((s) => s.items);
  useEffect(() => {
    requestPlaces();
  }, [items]);
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) requestPlaces();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return projects ?? NONE;
}
