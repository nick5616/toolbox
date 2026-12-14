import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Button, ColorSwatchPicker, Field, IconButton, MenuButton, Modal, Spinner, TextField, ToolHeader, toast } from "@/components";
import { ArchiverService, BoardsService, FilesService, JobStatus, LibraryService, type ProjectInfo } from "@/lib/api";
import { pickFromLibrary } from "@/blocks/library-picker";
import { useWindowDocument } from "@/desktop/window/hooks";
import { LastExport } from "@/editor/export/LastExport";
import { toAppError } from "@/lib/errors";
import { newHistory, pushHistory, redo, undo, type History } from "@/lib/history";
import { useCommands } from "@/lib/commands";
import { openTool } from "@/lib/openTool";
import { useBeforePopOut } from "@/lib/popout";
import { useJob, useJobs } from "@/state/jobs";
import { useModules } from "@/state/modules";
import {
  addArrow,
  addTiles,
  alignTiles,
  blankTile,
  BOARD_EXTS,
  bringToFront,
  deleteTiles,
  distributeTiles,
  duplicateTiles,
  fitView,
  groupAround,
  isWebUrl,
  matchSize,
  MAX_TILES,
  MODULE_ID,
  mergeNewTiles,
  patchTile,
  picturePaths,
  placeAround,
  removeArrow,
  patchArrow,
  moveTiles,
  sanitizeBoard,
  sendToBack,
  tilesBounds,
  type AlignMode,
  type Doc,
  type Tile,
} from "./model";
import { Canvas } from "./Canvas";
import { SelectionBar } from "./SelectionBar";
import { clearNoteCache, openLink } from "./Tiles";
import { exportBoardPicture } from "./render";
import { useAutosave, type SaveState } from "./useAutosave";
import styles from "./boards.module.css";

const SAVE_LABEL: Record<SaveState, string> = { idle: "", dirty: "Unsaved changes", saving: "Saving…", saved: "Saved", error: "Couldn't save" };

function fail(title: string, e: unknown): void {
  const err = toAppError(e);
  toast({ title, description: err.hint ? `${err.message} ${err.hint}` : err.message, tone: "danger" });
}

const isTyping = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};

/** Waits for one Web Archiver job and hands back the page it saved. */
function ArchiveWatcher({ jobId, tileId, onDone }: { jobId: string; tileId: string; onDone: (tileId: string, jobId: string, page: string | null) => void }) {
  const job = useJob(jobId);
  const status = job?.status;
  useEffect(() => {
    if (status === JobStatus.JobDone) onDone(tileId, jobId, job?.outputs.find((o) => /\.html?$/i.test(o.path))?.path ?? null);
    else if (status === JobStatus.JobFailed || status === JobStatus.JobCancelled) onDone(tileId, jobId, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  return null;
}

export interface EditorProps {
  project: ProjectInfo;
  initialDoc: Doc;
  incoming: { id: number; paths: string[] } | null;
  onClose: () => void;
  onInfo: (info: ProjectInfo) => void;
}

type Dialog = null | { kind: "link"; value: string } | { kind: "colour"; value: string } | { kind: "title"; id: string; value: string };

/** The open board: header, canvas and the selection bar. */
export function Editor({ project, initialDoc, incoming, onClose, onInfo }: EditorProps) {
  const [name, setName] = useState(project.name);
  const [hist, setHist] = useState<History<Doc>>(() => newHistory(initialDoc));
  const doc = hist.present;
  const [view, setView] = useState(initialDoc.view);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [selection, setSelection] = useState<string[]>([]);
  const [arrowSel, setArrowSel] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [archives, setArchives] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [lastExport, setLastExport] = useState<{ path: string; id: string; name: string } | null>(null);
  const [noteStamp, setNoteStamp] = useState(0);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const root = useRef<HTMLDivElement>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const notebook = useModules((s) => !!s.byId["notes"]);

  const autosave = useAutosave({
    projectId: project.id,
    name,
    doc,
    getView: () => viewRef.current,
    onSaved: onInfo,
  });
  useBeforePopOut(MODULE_ID, () => autosave.flush());
  useWindowDocument(name || project.name, autosave.state === "dirty" || autosave.state === "saving" || autosave.state === "error");

  // ---- editing ----
  const commit = useCallback((next: Doc, key?: string) => setHist((h) => pushHistory(h, next, key)), []);
  const onPatch = useCallback((id: string, patch: Partial<Tile>, key?: string) => setHist((h) => pushHistory(h, patchTile(h.present, id, patch), key)), []);
  const selectedSet = useMemo(() => new Set(selection), [selection]);
  const selectedTiles = useMemo(() => doc.tiles.filter((t) => selectedSet.has(t.id)), [doc.tiles, selectedSet]);
  const arrow = useMemo(() => doc.arrows.find((a) => a.id === arrowSel) ?? null, [doc.arrows, arrowSel]);

  const select = useCallback((ids: string[], arrowId: string | null = null) => {
    setSelection(ids);
    setArrowSel(arrowId);
    setEditingId((cur) => (cur && ids.includes(cur) ? cur : null));
  }, []);

  const centre = useCallback(() => {
    const v = viewRef.current;
    return { x: v.x + canvasSize.w / 2 / v.zoom, y: v.y + canvasSize.h / 2 / v.zoom };
  }, [canvasSize]);

  const addMany = useCallback(
    (tiles: Tile[]) => {
      if (tiles.length === 0) return;
      const room = MAX_TILES - docRef.current.tiles.length;
      if (room <= 0) {
        toast({ title: `A board holds up to ${MAX_TILES} tiles`, tone: "warn" });
        return;
      }
      const placed = placeAround(tiles.slice(0, room), centre());
      const r = addTiles(docRef.current, placed);
      commit(r.doc);
      select(placed.map((t) => t.id));
      if (tiles.length > room) toast({ title: `Only ${room} fit; the board is full`, tone: "warn" });
    },
    [centre, commit, select],
  );

  const addPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      try {
        const tiles = (await BoardsService.Tiles(paths)) ?? [];
        // A note must be in the Notes folder (Boards only reads there).
        const ok: Tile[] = [];
        let refused = 0;
        for (const t of tiles) {
          if (t.kind === "note") {
            try {
              await BoardsService.NotePreview(t.path);
            } catch {
              refused++;
              continue;
            }
          }
          ok.push({ ...t, colors: t.colors ?? [] });
        }
        if (refused > 0) toast({ title: `${refused} ${refused === 1 ? "note isn't" : "notes aren't"} in your Notes folder`, description: "Boards can show notes from there.", tone: "warn" });
        if (ok.length < paths.length - refused) toast({ title: "Some files can't go on a board", description: "Pictures, videos, sounds, notes and web links can.", tone: "warn" });
        addMany(ok);
      } catch (e) {
        fail("Couldn't add those", e);
      }
    },
    [addMany],
  );

  const pickFiles = useCallback(async () => {
    try {
      const paths = (await FilesService.PickWith("Add to the board", BOARD_EXTS, true)) ?? [];
      await addPaths(paths);
    } catch (e) {
      fail("Couldn't open the file picker", e);
    }
  }, [addPaths]);

  const pickLibrary = useCallback(async () => {
    const paths = await pickFromLibrary({ title: "Add to the board from Library", exts: BOARD_EXTS, multiple: true });
    await addPaths(paths);
  }, [addPaths]);

  const pickNotes = useCallback(async () => {
    try {
      const paths = (await FilesService.PickWith("Choose notes", [".md", ".markdown"], true)) ?? [];
      await addPaths(paths);
    } catch (e) {
      fail("Couldn't open the file picker", e);
    }
  }, [addPaths]);

  const addText = useCallback(() => {
    const t = blankTile("text", centre());
    addMany([t]);
    setEditingId(t.id);
  }, [addMany, centre]);

  const addLinkUrl = useCallback(
    (url: string) => {
      const u = url.trim();
      if (!isWebUrl(u)) {
        toast({ title: "That doesn't look like a web address", description: "Start it with http:// or https://", tone: "warn" });
        return false;
      }
      addMany([blankTile("link", centre(), { url: u })]);
      return true;
    },
    [addMany, centre],
  );

  const addColour = useCallback(
    (hex: string) => {
      addMany([blankTile("swatch", centre(), { colors: [hex.toLowerCase()] })]);
    },
    [addMany, centre],
  );

  const addGroup = useCallback(() => {
    const r = selection.length > 0 ? groupAround(docRef.current, selectedSet, "") : null;
    if (r) {
      commit(r.doc);
      select([r.id]);
      setEditingId(r.id);
      return;
    }
    const g = blankTile("group", centre());
    addMany([g]);
    setEditingId(g.id);
  }, [addMany, centre, commit, select, selection.length, selectedSet]);

  const removeSelected = useCallback(() => {
    if (arrowSel) {
      commit(removeArrow(docRef.current, arrowSel));
      select([]);
    } else if (selection.length > 0) {
      commit(deleteTiles(docRef.current, selectedSet));
      select([]);
    }
  }, [arrowSel, commit, select, selection.length, selectedSet]);

  const duplicate = useCallback(() => {
    const r = duplicateTiles(docRef.current, selectedSet);
    if (r.ids.length === 0) return;
    commit(r.doc);
    select(r.ids);
  }, [commit, select, selectedSet]);

  const fit = useCallback(() => setView(fitView(tilesBounds(docRef.current.tiles), canvasSize.w, canvasSize.h)), [canvasSize]);
  const onView = useCallback(
    (v: typeof view) => {
      setView(v);
      autosave.viewMoved();
    },
    [autosave],
  );

  // A board that was saved without a view opens fitted around its tiles.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || canvasSize.w === 0) return;
    fitted.current = true;
    const v = initialDoc.view;
    if (initialDoc.tiles.length > 0 && v.x === 0 && v.y === 0 && v.zoom === 1) fit();
  }, [canvasSize.w, fit, initialDoc]);

  // Pictures and links sent here while the board is open.
  const lastIncoming = useRef(0);
  useEffect(() => {
    if (!incoming || incoming.id === lastIncoming.current) return;
    lastIncoming.current = incoming.id;
    const links = incoming.paths.filter(isWebUrl);
    const files = incoming.paths.filter((p) => !isWebUrl(p));
    if (links.length > 0) addMany(links.map((u) => blankTile("link", centre(), { url: u })));
    void addPaths(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  // ---- colours of a picture ----
  const palette = useCallback(
    async (t: Tile) => {
      try {
        const colors = (await BoardsService.Palette(t.path, 6)) ?? [];
        if (colors.length === 0) {
          toast({ title: "No colours found in that picture", tone: "warn" });
          return;
        }
        const sw = blankTile("swatch", { x: 0, y: 0 }, { colors, source: t.path, w: Math.max(160, Math.min(t.w, 480)), h: 72, x: t.x, y: t.y + t.h + 16 });
        const r = addTiles(docRef.current, [sw]);
        commit(r.doc);
        select([sw.id]);
      } catch (e) {
        fail("Couldn't read the colours", e);
      }
    },
    [commit, select],
  );

  // ---- archiving a link ----
  const archive = useCallback(async (t: Tile) => {
    try {
      const o = await ArchiverService.Defaults();
      const jobs = (await ArchiverService.Enqueue([t.url], o)) ?? [];
      const job = jobs[0];
      if (job) setArchives((a) => ({ ...a, [t.id]: job.id }));
    } catch (e) {
      fail("Couldn't archive the page", e);
    }
  }, []);
  const archiveDone = useCallback(
    (tileId: string, jobId: string, page: string | null) => {
      setArchives((a) => {
        if (a[tileId] !== jobId) return a;
        const { [tileId]: _gone, ...rest } = a;
        return rest;
      });
      if (page) {
        onPatch(tileId, { preview: page });
        toast({ title: "Page archived", description: "Its copy is in your library under Web Archive.", tone: "success" });
      } else toast({ title: "The page couldn't be archived", tone: "danger" });
    },
    [onPatch],
  );

  // ---- jobs that add tiles ("Add to board" step) ----
  const doneJobs = useJobs((s) => Object.values(s.byId).reduce((n, j) => n + (j.moduleId === MODULE_ID && j.status === JobStatus.JobDone ? 1 : 0), 0));
  useEffect(() => {
    let off = false;
    const refresh = () => {
      BoardsService.Get(project.id)
        .then((raw) => {
          if (off) return;
          const fresh = sanitizeBoard(raw);
          const cur = docRef.current;
          const merged = mergeNewTiles(cur, fresh as Doc);
          if (merged !== cur) {
            // The job saved them already, so this only shows them; no undo step.
            setHist((h) => ({ ...h, present: merged }));
          }
        })
        .catch(() => undefined);
    };
    if (doneJobs > 0) refresh();
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      off = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [project.id, doneJobs]);

  // ---- export ----
  const exportPicture = useCallback(async () => {
    if (docRef.current.tiles.length === 0) {
      toast({ title: "Put something on the board first", tone: "warn" });
      return;
    }
    setExporting(true);
    try {
      await autosave.flush();
      const r = await exportBoardPicture(project.id, { ...docRef.current, view: viewRef.current });
      setLastExport({ path: r.output.path, id: r.output.id, name: r.output.name });
      toast({ title: "Exported the board", description: `${r.width}×${r.height} in ${r.output.path.split(/[\\/]/).slice(-2, -1)[0] ?? "Boards"}`, tone: "success" });
    } catch (e) {
      fail("Couldn't export the board", e);
    } finally {
      setExporting(false);
    }
  }, [autosave, project.id]);

  const toComposer = useCallback(() => {
    const paths = picturePaths(docRef.current, selectedSet);
    if (paths.length === 0) {
      toast({ title: "There are no pictures to send", tone: "warn" });
      return;
    }
    void openTool("photo-composer", paths);
  }, [selectedSet]);

  // ---- commands in the palette ----
  useCommands([
    { id: "tool.addFiles", title: "Add files…", section: "Actions", shortcut: "Mod+O", icon: "plus", run: () => void pickFiles() },
    { id: "boards.text", title: "Add a text card", section: "Boards", icon: "type", run: addText },
    { id: "boards.link", title: "Add a link…", section: "Boards", icon: "link", run: () => setDialog({ kind: "link", value: "" }) },
    { id: "boards.group", title: "Group the selection", section: "Boards", icon: "frame", run: addGroup },
    { id: "boards.export", title: "Export the board as a picture", section: "Boards", icon: "download", run: () => void exportPicture() },
    { id: "boards.fit", title: "Fit the whole board in view", section: "Boards", icon: "maximize-2", run: fit },
  ]);

  // ---- keyboard ----
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === "z") {
      e.preventDefault();
      setHist(e.shiftKey ? redo : undo);
    } else if (mod && k === "y") {
      e.preventDefault();
      setHist(redo);
    } else if (mod && k === "a") {
      e.preventDefault();
      select(docRef.current.tiles.map((t) => t.id));
    } else if (mod && k === "d") {
      e.preventDefault();
      duplicate();
    } else if (mod && k === "g") {
      e.preventDefault();
      addGroup();
    } else if (mod && k === "0") {
      e.preventDefault();
      fit();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeSelected();
    } else if (e.key === "Escape") {
      if (linking) {
        setLinking(false);
        setLinkFrom(null);
      } else select([]);
    } else if (!mod && k === "a" && selection.length === 1) {
      e.preventDefault();
      startLink();
    } else if (e.key.startsWith("Arrow") && selection.length > 0) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      const ids = new Set(selection);
      commit(moveTiles(docRef.current, ids, dx, dy), "nudge");
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const text = e.clipboardData.getData("text/plain").trim();
    if (!text) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0 && lines.length <= 30 && lines.every(isWebUrl)) addMany(lines.map((u) => blankTile("link", centre(), { url: u })));
    else addMany([blankTile("text", centre(), { text: text.slice(0, 5000) })]);
  };

  const startLink = () => {
    setLinking(true);
    setLinkFrom(selection[0] ?? null);
    if (selection.length === 0) toast({ title: "Click the tile the arrow starts from", tone: "neutral" });
  };
  const onLinkPick = (id: string) => {
    if (!linkFrom) {
      setLinkFrom(id);
      return;
    }
    if (id !== linkFrom) {
      const next = addArrow(docRef.current, linkFrom, id);
      if (next !== docRef.current) commit(next);
    }
    setLinking(false);
    setLinkFrom(null);
  };

  const undoable = hist.past.length > 0;
  const redoable = hist.future.length > 0;

  const header = (
    <div className={styles.headerBar} role="toolbar" aria-label="Board tools">
      <Button size="sm" variant="ghost" icon="chevron-left" data-tip="Save and go back to your boards" onClick={onClose}>
        Boards
      </Button>
      <TextField size="sm" aria-label="Board name" data-tip="Name of this board (used for the exported picture too)" wrapperClassName={styles.name} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <span className={styles.status} role="status" data-state={autosave.state} data-tip="Changes are saved automatically as you work">
        {SAVE_LABEL[autosave.state]}
      </span>
      <span className={styles.barSpacer} />
      {exporting ? <Spinner size={14} label="Exporting" /> : null}
      <MenuButton
        size="sm"
        variant="secondary"
        label="Add"
        icon="plus"
        data-tip="Put something on the board: pictures, videos, sounds, notes, text, links, colours"
        items={() => [
          { id: "files", label: "Pictures, videos, sounds…", icon: "image", tip: "Choose files from your computer", onSelect: () => void pickFiles() },
          { id: "lib", label: "From Library…", icon: "history", tip: "Choose files Toolbox already made", onSelect: () => void pickLibrary() },
          { id: "note", label: "Note…", icon: "file-text", tip: "Show a note from your Notes folder", onSelect: () => void pickNotes() },
          { id: "text", label: "Text card", icon: "type", onSelect: addText },
          { id: "link", label: "Link…", icon: "link", onSelect: () => setDialog({ kind: "link", value: "" }) },
          { id: "colour", label: "Colour…", icon: "palette", onSelect: () => setDialog({ kind: "colour", value: "#ff8c42" }) },
          { id: "group", label: selection.length > 0 ? "Group the selection" : "Empty group", icon: "frame", onSelect: addGroup },
        ]}
      />
      <IconButton icon="undo-2" label="Undo" data-tip="Undo the last change" kbd="Ctrl+Z" disabled={!undoable} onClick={() => setHist(undo)} />
      <IconButton icon="redo-2" label="Redo" data-tip="Redo the change you just undid" kbd="Ctrl+Shift+Z" disabled={!redoable} onClick={() => setHist(redo)} />
      <MenuButton
        size="sm"
        variant="ghost"
        label="More actions"
        icon="ellipsis"
        data-tip="Backdrop, Photo Composer, fit"
        items={() => [
          { id: "fit", label: "Fit everything in view", icon: "maximize-2", onSelect: fit },
          { id: "grid-dots", label: "Dotted backdrop", onSelect: () => commit({ ...docRef.current, grid: "dots" }) },
          { id: "grid-lines", label: "Ruled backdrop", onSelect: () => commit({ ...docRef.current, grid: "lines" }) },
          { id: "grid-none", label: "Plain backdrop", onSelect: () => commit({ ...docRef.current, grid: "none" }) },
          { id: "composer", label: selection.length > 0 ? "Open the selected pictures in Photo Composer" : "Open the pictures in Photo Composer", icon: "layers", tip: "Hand the pictures to Photo Composer to arrange them as one image", onSelect: toComposer },
          { id: "notes", label: "Refresh notes", icon: "refresh-cw", tip: "Read the notes on the board again", onSelect: () => { clearNoteCache(); setNoteStamp((n) => n + 1); } },
        ]}
      />
      <Button size="sm" variant="primary" icon="download" collapsible disabled={exporting} data-tip="Render the whole board as one picture into your library (Boards folder)" onClick={() => void exportPicture()}>
        Export
      </Button>
    </div>
  );

  return (
    <div ref={root} className={styles.editor} onKeyDown={onKeyDown} onPaste={onPaste} data-testid="board-editor">
      <ToolHeader className={styles.headerSlot}>{header}</ToolHeader>
      {Object.entries(archives).map(([tileId, jobId]) => (
        <ArchiveWatcher key={jobId} jobId={jobId} tileId={tileId} onDone={archiveDone} />
      ))}
      <Canvas
        doc={doc}
        view={view}
        onView={onView}
        selection={selection}
        arrowSel={arrowSel}
        onSelect={select}
        onCommit={commit}
        editingId={editingId}
        onEditing={setEditingId}
        onPatch={onPatch}
        linking={linking}
        linkFrom={linkFrom}
        onLinkPick={onLinkPick}
        noteStamp={noteStamp}
        onSize={(w, h) => setCanvasSize((c) => (c.w === w && c.h === h ? c : { w, h }))}
      />
      {doc.tiles.length === 0 ? (
        <div className={styles.emptyHint} aria-hidden="true">
          <strong>An empty board</strong>
          <span>Drop pictures, links or notes here, paste a web address, or use Add.</span>
        </div>
      ) : null}
      {linking ? <div className={styles.linkHint}>{linkFrom ? "Click the tile the arrow points to" : "Click the tile the arrow starts from"} · Esc to cancel</div> : null}
      <div className={styles.bottom}>
        {lastExport ? (
          <LastExport path={lastExport.path} outputId={lastExport.id} moduleId={MODULE_ID} name={lastExport.name} onDismiss={() => setLastExport(null)} />
        ) : null}
        <SelectionBar
          tiles={selectedTiles}
          arrow={arrow}
          archiving={new Set(Object.keys(archives))}
          notebook={notebook}
          onAlign={(m: AlignMode) => commit(alignTiles(doc, selectedSet, m))}
          onDistribute={(a) => commit(distributeTiles(doc, selectedSet, a))}
          onMatch={(w) => commit(matchSize(doc, selection, w))}
          onGroup={addGroup}
          onDuplicate={duplicate}
          onDelete={removeSelected}
          onFront={() => commit(bringToFront(doc, selectedSet))}
          onBack={() => commit(sendToBack(doc, selectedSet))}
          onConnect={startLink}
          onPatch={onPatch}
          onArrowLabel={(id, label) => commit(patchArrow(doc, id, { label }), `arrow:${id}`)}
          onDeleteArrow={(id) => {
            commit(removeArrow(doc, id));
            select([]);
          }}
          onPalette={(t) => void palette(t)}
          onOpenLink={openLink}
          onArchive={(t) => void archive(t)}
          onReveal={(p) => void LibraryService.RevealPath(p).catch((e) => fail("Couldn't show the file", e))}
          onOpenNote={(p) => void openTool("notes", [p])}
          onEditTitle={(t) => setDialog({ kind: "title", id: t.id, value: t.title })}
        />
      </div>
      {dialog?.kind === "link" ? (
        <Modal
          title="Add a link"
          confirmLabel="Add"
          confirmDisabled={!isWebUrl(dialog.value)}
          onConfirm={() => {
            if (addLinkUrl(dialog.value)) setDialog(null);
          }}
          onClose={() => setDialog(null)}
        >
          <Field label="Web address" hint="Start it with http:// or https://">
            {(c) => <TextField {...c} autoFocus mono data-tip="The page to link to" value={dialog.value} placeholder="https://" onChange={(e) => setDialog({ kind: "link", value: e.target.value })} />}
          </Field>
        </Modal>
      ) : null}
      {dialog?.kind === "colour" ? (
        <Modal
          title="Add a colour"
          confirmLabel="Add"
          onConfirm={() => {
            addColour(dialog.value);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        >
          <ColorSwatchPicker aria-label="Colour" value={dialog.value} onChange={(v) => setDialog({ kind: "colour", value: v })} />
          <input type="color" aria-label="Pick a colour" value={/^#[0-9a-f]{6}$/i.test(dialog.value) ? dialog.value : "#ff8c42"} onChange={(e) => setDialog({ kind: "colour", value: e.target.value })} />
        </Modal>
      ) : null}
      {dialog?.kind === "title" ? (
        <Modal
          title="Link title"
          confirmLabel="Save"
          onConfirm={() => {
            onPatch(dialog.id, { title: dialog.value.trim() });
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        >
          <Field label="Title" hint="Shown on the tile instead of the address.">
            {(c) => <TextField {...c} autoFocus data-tip="What this link is" value={dialog.value} maxLength={200} onChange={(e) => setDialog({ kind: "title", id: dialog.id, value: e.target.value })} />}
          </Field>
        </Modal>
      ) : null}
    </div>
  );
}
