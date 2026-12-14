import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { toast } from "@/components";
import { NotesService, type NoteBacklink, type NoteListing, type NoteRow } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { on } from "@/lib/events";
import type { NoteEditorHandle } from "./editor/NoteEditor";
import { makeResolver } from "./resolve";

export type SaveState = "saved" | "saving" | "dirty" | "error" | "conflict";

/** The note in the editor. `text` is only what was loaded; the editor owns the live text. */
export interface OpenDoc {
  path: string;
  title: string;
  text: string;
  /** Bumped when the editor's text is replaced from disk. */
  revision: number;
  /** A heading to scroll to once loaded. */
  heading: string;
}

export const AUTOSAVE_MS = 1000;
const HOLD_MS = 10_000;
const EMPTY: NoteListing = { notes: [], folders: [] };

function normalise(l: NoteListing): NoteListing {
  return { notes: (l.notes ?? []).map((n) => ({ ...n, tags: n.tags ?? [] })), folders: l.folders ?? [] };
}

/** Everything the Notebook view does with the service: list, open, autosave, conflicts, links. */
export function useNotebook(editor: RefObject<NoteEditorHandle | null>) {
  const [list, setList] = useState<NoteListing>(EMPTY);
  const [doc, setDoc] = useState<OpenDoc | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState("");
  const [backlinks, setBacklinks] = useState<NoteBacklink[]>([]);
  const [unlinked, setUnlinked] = useState<NoteBacklink[] | null>(null);
  const [gone, setGone] = useState(false);

  const docRef = useRef<OpenDoc | null>(null);
  const baseMTime = useRef(0);
  const editVersion = useRef(0);
  const savedVersion = useRef(0);
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revision = useRef(0);
  const conflict = useRef(false);

  const rows: readonly NoteRow[] = list.notes ?? [];
  const listRef = useRef(rows);
  listRef.current = rows;
  const resolve = useMemo(() => makeResolver(rows), [rows]);

  const refreshList = useCallback(async () => {
    try {
      setList(normalise(await NotesService.List()));
    } catch (e) {
      toast({ title: "Couldn't read your notes", description: toAppError(e).message, tone: "danger" });
    }
  }, []);

  const loadLinks = useCallback(async (path: string) => {
    try {
      const b = await NotesService.Backlinks(path);
      if (docRef.current?.path === path) setBacklinks(b ?? []);
    } catch {
      /* the panel just stays as it was */
    }
    setUnlinked(null);
    try {
      const u = await NotesService.Unlinked(path);
      if (docRef.current?.path === path) setUnlinked(u ?? []);
    } catch {
      /* unlinked mentions are a bonus */
    }
  }, []);

  const apply = useCallback(
    (d: { path: string; title: string; content: string; mtime: number }, heading = "") => {
      baseMTime.current = d.mtime;
      editVersion.current = savedVersion.current = 0;
      conflict.current = false;
      revision.current += 1;
      const next: OpenDoc = { path: d.path, title: d.title, text: d.content, revision: revision.current, heading };
      docRef.current = next;
      setDoc(next);
      setSaveState("saved");
      setSaveError("");
      setGone(false);
      void loadLinks(d.path);
    },
    [loadLinks],
  );

  const doSave = useCallback(
    async (force = false): Promise<void> => {
      const cur = docRef.current;
      if (!cur) return;
      if (saving.current) {
        await saving.current;
        if (editVersion.current === savedVersion.current && !force) return;
      }
      const version = editVersion.current;
      const text = editor.current?.getText();
      if (text === undefined) return;
      setSaveState("saving");
      const run = (async () => {
        try {
          const res = await NotesService.Save(cur.path, text, baseMTime.current, force);
          if (docRef.current?.path !== cur.path) return;
          if (res.conflict) {
            conflict.current = true;
            setSaveState("conflict");
            return;
          }
          conflict.current = false;
          baseMTime.current = res.mtime;
          savedVersion.current = version;
          if (res.title && res.title !== docRef.current.title) {
            docRef.current = { ...docRef.current, title: res.title };
            setDoc(docRef.current);
          }
          setSaveError("");
          setSaveState(editVersion.current === version ? "saved" : "dirty");
        } catch (e) {
          setSaveError(toAppError(e).message);
          setSaveState("error");
        }
      })();
      saving.current = run;
      await run;
      saving.current = null;
      if (editVersion.current !== savedVersion.current && !conflict.current) schedule();
      else if (!conflict.current) {
        void refreshList();
        void loadLinks(cur.path);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, refreshList, loadLinks],
  );

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void doSave();
    }, AUTOSAVE_MS);
  }, [doSave]);

  /** The editor reports a change. */
  const markDirty = useCallback(() => {
    editVersion.current += 1;
    if (!conflict.current) setSaveState((s) => (s === "saving" ? s : "dirty"));
    if (!conflict.current) schedule();
  }, [schedule]);

  /** Saves now when there is anything unsaved. */
  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (saving.current) await saving.current;
    if (docRef.current && editVersion.current !== savedVersion.current && !conflict.current) await doSave();
  }, [doSave]);

  const open = useCallback(
    async (path: string, heading = ""): Promise<boolean> => {
      if (docRef.current?.path === path) {
        if (heading) editor.current?.scrollToHeading(heading);
        return true;
      }
      await flush();
      if (conflict.current) return false; // finish the conflict first
      try {
        apply(await NotesService.Open(path), heading);
        return true;
      } catch (e) {
        toast({ title: "Couldn't open that note", description: toAppError(e).message, tone: "danger" });
        return false;
      }
    },
    [apply, editor, flush],
  );

  const openDaily = useCallback(
    async (date = "") => {
      await flush();
      if (conflict.current) return;
      try {
        const d = await NotesService.Daily(date);
        apply(d);
        void refreshList();
      } catch (e) {
        toast({ title: "Couldn't open the daily note", description: toAppError(e).message, tone: "danger" });
      }
    },
    [apply, flush, refreshList],
  );

  const create = useCallback(
    async (folder: string, title: string, template: string): Promise<boolean> => {
      await flush();
      if (conflict.current) return false;
      try {
        apply(await NotesService.Create(folder, title, template));
        void refreshList();
        return true;
      } catch (e) {
        toast({ title: "Couldn't make the note", description: toAppError(e).message, tone: "danger" });
        return false;
      }
    },
    [apply, flush, refreshList],
  );

  /** The conflict banner's two answers. */
  const resolveConflict = useCallback(
    async (keep: "mine" | "theirs") => {
      const cur = docRef.current;
      if (!cur) return;
      if (keep === "mine") {
        await doSave(true);
        return;
      }
      conflict.current = false;
      try {
        apply(await NotesService.Open(cur.path));
      } catch (e) {
        toast({ title: "Couldn't reload the note", description: toAppError(e).message, tone: "danger" });
      }
    },
    [apply, doSave],
  );

  /** Puts an earlier version back (the text it replaces is kept as a version). */
  const restore = useCallback(
    async (text: string) => {
      await flush();
      const cur = docRef.current;
      if (!cur) return;
      try {
        await NotesService.Save(cur.path, text, baseMTime.current, true);
        apply(await NotesService.Open(cur.path));
        void refreshList();
      } catch (e) {
        toast({ title: "Couldn't restore that version", description: toAppError(e).message, tone: "danger" });
      }
    },
    [apply, flush, refreshList],
  );

  const rename = useCallback(
    async (from: string, to: string): Promise<boolean> => {
      await flush();
      try {
        const res = await NotesService.Rename(from, to);
        if (docRef.current?.path === from) {
          const next = { ...docRef.current, path: res.path };
          docRef.current = next;
          setDoc(next);
          void loadLinks(res.path);
        }
        void refreshList();
        toast({ title: res.updated > 0 ? `Renamed. ${res.updated === 1 ? "1 note" : `${res.updated} notes`} linking to it updated` : "Renamed", tone: "success" });
        return true;
      } catch (e) {
        toast({ title: "Couldn't rename", description: toAppError(e).message, tone: "danger" });
        return false;
      }
    },
    [flush, loadLinks, refreshList],
  );

  const trash = useCallback(
    async (path: string): Promise<boolean> => {
      try {
        if (docRef.current?.path === path) await flush();
        await NotesService.Trash(path);
        if (docRef.current?.path === path) {
          docRef.current = null;
          setDoc(null);
          setBacklinks([]);
          setUnlinked(null);
          conflict.current = false;
          setSaveState("saved");
        }
        void refreshList();
        toast({ title: "Moved to the Trash", tone: "success" });
        return true;
      } catch (e) {
        toast({ title: "Couldn't move it to the Trash", description: toAppError(e).message, tone: "danger" });
        return false;
      }
    },
    [flush, refreshList],
  );

  // Initial load, the watcher hold and change events.
  useEffect(() => {
    void refreshList();
    const hold = () => void NotesService.Hold().catch(() => undefined);
    hold();
    const iv = setInterval(hold, HOLD_MS);
    let pending: ReturnType<typeof setTimeout> | null = null;
    const off = on("notes:changed", (ev) => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = null;
        void refreshList();
        const cur = docRef.current;
        if (!cur || saving.current) return;
        if ((ev.removed ?? []).includes(cur.path)) {
          setGone(true);
          return;
        }
        if (!(ev.paths ?? []).includes(cur.path)) {
          if ((ev.paths ?? []).length > 0) void loadLinks(cur.path);
          return;
        }
        void NotesService.Open(cur.path).then(
          (d) => {
            if (docRef.current?.path !== cur.path || d.mtime === baseMTime.current) return;
            if (editVersion.current === savedVersion.current) apply(d, "");
            else {
              conflict.current = true;
              setSaveState("conflict");
            }
          },
          () => undefined,
        );
      }, 250);
    });
    return () => {
      off();
      clearInterval(iv);
      if (pending) clearTimeout(pending);
    };
  }, [apply, loadLinks, refreshList]);

  // Leaving the tool saves what's pending.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      const cur = docRef.current;
      const text = editor.current?.getText();
      if (cur && text !== undefined && editVersion.current !== savedVersion.current && !conflict.current) {
        void NotesService.Save(cur.path, text, baseMTime.current, false).catch(() => undefined);
      }
    },
    [editor],
  );

  const dirty = saveState === "dirty" || saveState === "saving" || saveState === "conflict" || saveState === "error";

  return {
    list, rows, resolve, doc, saveState, saveError, dirty, gone, backlinks, unlinked,
    refreshList, open, openDaily, create, rename, restore, trash, markDirty, flush, save: () => doSave(false), resolveConflict,
  };
}
