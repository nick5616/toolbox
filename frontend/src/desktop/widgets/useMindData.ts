/**
 * Data for the second-brain widgets (Part B §B2.8). Each loads once, again when
 * the window is shown or focused (the tool that changes it runs in another
 * window), and for the Inbox on `inbox:changed`; never on a timer. A failed
 * call leaves the widget empty (and therefore silent).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BoardsService, InboxService, LaterService, NotesService, WorkbenchService, type LaterItem, type WorkbenchNextAction } from "@/lib/api";
import { on } from "@/lib/events";
import { candidatesFrom, type ResurfaceCandidate } from "./resurface";

/** Runs `load` now, when the page becomes visible and when the window gets focus. */
function useReload(load: () => void): void {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    const run = () => ref.current();
    const onVisible = () => {
      if (!document.hidden) run();
    };
    run();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", run);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", run);
    };
  }, []);
}

/** Calls a binding without letting a throw or a rejection escape. */
async function safe<T>(call: () => PromiseLike<T>, fallback: T): Promise<T> {
  try {
    return await call();
  } catch {
    return fallback;
  }
}

/** Items waiting in the Inbox. */
export function useInboxOpen(): number {
  const [n, setN] = useState(0);
  useReload(() => void safe(() => InboxService.OpenCount(), 0).then((v) => setN(typeof v === "number" ? v : 0)));
  useEffect(() => {
    try {
      return on("inbox:changed", (e) => setN(Math.max(0, e?.open ?? 0)));
    } catch {
      return undefined;
    }
  }, []);
  return n;
}

/** The first open action of each active project. */
export function useNextActions(limit = 5): WorkbenchNextAction[] {
  const [items, setItems] = useState<WorkbenchNextAction[]>([]);
  useReload(() => void safe(() => WorkbenchService.NextActions(limit), null).then((v) => setItems(Array.isArray(v) ? v : [])));
  return items;
}

/** The Later item in progress, or null. */
export function useLaterContinue(): LaterItem | null {
  const [item, setItem] = useState<LaterItem | null>(null);
  useReload(() => void safe(() => LaterService.Continue(), null).then((v) => setItem(v && typeof v === "object" ? v : null)));
  return item;
}

/** Notes and boards (with their ages): what Resurface chooses among. */
export function useResurfaceCandidates(): ResurfaceCandidate[] {
  const [list, setList] = useState<ResurfaceCandidate[]>([]);
  const load = useCallback(() => {
    void (async () => {
      const [notes, boards] = await Promise.all([safe(() => NotesService.List(), null), safe(() => BoardsService.List(), null)]);
      setList(candidatesFrom(notes?.notes ?? [], boards ?? []));
    })();
  }, []);
  useReload(load);
  return list;
}
