import { useCallback, useEffect, useRef, useState } from "react";
import { BoardsService, type ProjectInfo } from "@/lib/api";
import type { Doc } from "./model";
import { saveBoardThumb } from "./render";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

export const AUTOSAVE_MS = 800;
export const THUMB_MS = 3000;

/** Boards being deleted: their editors must not save again on the way out. */
export const discardedBoards = new Set<string>();

export interface AutosaveOptions {
  projectId: string;
  name: string;
  doc: Doc;
  /** The view (pan and zoom) is saved with the document but never makes it dirty. */
  getView: () => Doc["view"];
  onSaved?: (info: ProjectInfo) => void;
  delayMs?: number;
}

export interface Autosave {
  state: SaveState;
  /** Saves now (when dirty, or always with force) and waits for it. */
  flush: (force?: boolean) => Promise<void>;
  /** The view moved: save it with the next save, or when the board closes. */
  viewMoved: () => void;
}

/**
 * Saves the board 800 ms after the last change, then draws its thumbnail a few
 * seconds later (so a burst of edits makes one). One save is in flight at a
 * time; edits made meanwhile trigger one more round.
 */
export function useAutosave(opts: AutosaveOptions): Autosave {
  const { projectId, name, doc } = opts;
  const delay = opts.delayMs ?? AUTOSAVE_MS;
  const [state, setState] = useState<SaveState>("idle");
  const latest = useRef({ name, doc });
  latest.current = { name, doc };
  const saved = useRef({ name, doc });
  const getView = useRef(opts.getView);
  getView.current = opts.getView;
  const onSaved = useRef(opts.onSaved);
  onSaved.current = opts.onSaved;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const failed = useRef(false);
  const mounted = useRef(true);
  const viewDirty = useRef(false);
  const idRef = useRef(projectId);
  idRef.current = projectId;

  const set = useCallback((s: SaveState) => {
    if (mounted.current) setState(s);
  }, []);

  const saveOnce = useCallback(async () => {
    const { name: n, doc: d } = latest.current;
    const id = idRef.current;
    if (discardedBoards.has(id)) return;
    set("saving");
    const toSave = { ...d, view: getView.current() };
    try {
      const info = await BoardsService.Save(id, n, toSave);
      saved.current = { name: n, doc: d };
      viewDirty.current = false;
      failed.current = false;
      set(latest.current.doc === d && latest.current.name === n ? "saved" : "dirty");
      onSaved.current?.(info);
    } catch {
      failed.current = true;
      set("error");
      return;
    }
    if (thumbTimer.current) clearTimeout(thumbTimer.current);
    thumbTimer.current = setTimeout(() => {
      thumbTimer.current = null;
      if (!discardedBoards.has(id)) saveBoardThumb(id, d).catch(() => undefined); // a convenience; the board itself is saved
    }, THUMB_MS);
  }, [set]);

  const run = useCallback((): Promise<void> => {
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const p = (async () => {
      do {
        again.current = false;
        await saveOnce();
      } while (again.current && !failed.current);
    })().finally(() => {
      inflight.current = null;
    });
    inflight.current = p;
    return p;
  }, [saveOnce]);

  const isDirty = (): boolean => latest.current.doc !== saved.current.doc || latest.current.name !== saved.current.name;

  useEffect(() => {
    if (!isDirty()) return;
    set("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void run();
    }, delay);
  }, [doc, name, delay, run, set]);

  const flush = useCallback(
    async (force = false) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (isDirty() || force) await run();
      else if (inflight.current) await inflight.current;
    },
    [run],
  );

  const viewMoved = useCallback(() => {
    viewDirty.current = true;
  }, []);

  // Leaving the view: save what is pending (the view too).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (thumbTimer.current) clearTimeout(thumbTimer.current);
      if (isDirty() || viewDirty.current) void run();
    };
  }, [run]);

  return { state, flush, viewMoved };
}
