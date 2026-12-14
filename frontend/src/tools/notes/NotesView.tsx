import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Banner, Button, ConfirmDialog, EmptyState, IconButton, Kbd, MenuButton, Spinner, toast, type BadgeTone, type MenuItem } from "@/components";
import { ToolHeader } from "@/components/ToolHeader";
import { useWindowDocument } from "@/desktop/window/hooks";
import { LibraryService, NotesService } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { copyText } from "@/lib/copy";
import { displayPath } from "@/lib/displayPath";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { revealLabel } from "@/lib/platform";
import { useShortcut } from "@/lib/shortcuts";
import { useElementSize } from "@/lib/useElementSize";
import { useModuleOptions } from "@/tools/_kit/useModuleOptions";
import type { ToolViewProps } from "@/tools";
import { BacklinksPanel } from "./BacklinksPanel";
import { NewNoteDialog, RenameDialog, VersionsDialog } from "./Dialogs";
import { NoteTree } from "./NoteTree";
import type { NoteEditorHandle } from "./editor/NoteEditor";
import { stemOf } from "./resolve";
import { type TemplateId } from "./templates";
import { useNotebook, type SaveState } from "./useNotebook";
import styles from "./NotesView.module.css";

// Notebook (Phase 28 Part B §B2.2): plain Markdown notes in the library's
// Notes folder. CodeMirror 6 is loaded only when this tool opens.
const NoteEditor = lazy(() => import("./editor/NoteEditor"));

interface Prefs {
  lastPath: string;
  collapsed: string[];
  /** null = automatic (by width). */
  tree: boolean | null;
  side: boolean | null;
}

const DEFAULT_PREFS: Prefs = { lastPath: "", collapsed: [], tree: null, side: null };

export function sanitizePrefs(saved: unknown, d: Prefs): Prefs {
  if (!saved || typeof saved !== "object") return d;
  const r = saved as Record<string, unknown>;
  return {
    lastPath: typeof r.lastPath === "string" ? r.lastPath : d.lastPath,
    collapsed: Array.isArray(r.collapsed) ? r.collapsed.filter((x): x is string => typeof x === "string") : d.collapsed,
    tree: typeof r.tree === "boolean" ? r.tree : null,
    side: typeof r.side === "boolean" ? r.side : null,
  };
}

const STATE_BADGE: Record<SaveState, { tone: BadgeTone; label: string; tip: string }> = {
  saved: { tone: "ok", label: "Saved", tip: "Everything is saved to the note's file" },
  saving: { tone: "neutral", label: "Saving…", tip: "Writing the note's file" },
  dirty: { tone: "accent", label: "Unsaved", tip: "Saves by itself a moment after you stop typing (Ctrl/Cmd+S saves now)" },
  error: { tone: "danger", label: "Not saved", tip: "The note couldn't be written; see the message above the text" },
  conflict: { tone: "warn", label: "Changed on disk", tip: "Another program changed this file while you were editing" },
};

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export default function NotesView({ moduleId }: ToolViewProps) {
  const editor = useRef<NoteEditorHandle>(null);
  const nb = useNotebook(editor);
  const { doc, list } = nb;
  const [prefs, setPrefs, prefsLoaded] = useModuleOptions<Prefs>(moduleId, DEFAULT_PREFS, sanitizePrefs);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const { width } = useElementSize(root);
  const [filter, setFilter] = useState("");
  const [newNote, setNewNote] = useState<{ folder: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [versions, setVersions] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [abs, setAbs] = useState("");
  const [folder, setFolder] = useState("");
  const [linksVersion, setLinksVersion] = useState(0);

  const showTree = prefs.tree ?? width >= 640;
  const showSide = prefs.side ?? width >= 900;
  const collapsed = useMemo(() => new Set(prefs.collapsed), [prefs.collapsed]);

  useWindowDocument(doc ? doc.title : null, nb.saveState !== "saved");

  // The note list changed: redraw which [[links]] resolve.
  useEffect(() => setLinksVersion((v) => v + 1), [nb.rows]);

  // Reopen the note you were on.
  const restored = useRef(false);
  useEffect(() => {
    if (!prefsLoaded || restored.current) return;
    restored.current = true;
    if (prefs.lastPath) void nb.open(prefs.lastPath);
  }, [prefsLoaded, prefs.lastPath, nb]);
  useEffect(() => {
    if (doc && prefsLoaded && doc.path !== prefs.lastPath) setPrefs((p) => ({ ...p, lastPath: doc.path }));
  }, [doc, prefsLoaded, prefs.lastPath, setPrefs]);

  // Where the note lives on disk (for Show in folder, Open, Save a copy).
  useEffect(() => {
    setAbs("");
    if (!doc) return;
    let off = false;
    NotesService.AbsPath(doc.path).then((p) => !off && setAbs(p), () => undefined);
    return () => {
      off = true;
    };
  }, [doc?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  // A heading link scrolls once the note is loaded.
  useEffect(() => {
    if (doc?.heading) {
      const t = setTimeout(() => editor.current?.scrollToHeading(doc.heading), 50);
      return () => clearTimeout(t);
    }
  }, [doc?.path, doc?.revision, doc?.heading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Send to → Notebook: files become links, text goes in under its title.
  useToolHandoff(moduleId, (h) => {
    // The desktop's Resurface widget opens a note by path (Handoff.project.id is the note's path here).
    if (h.project?.id) {
      void nb.open(h.project.id);
      return;
    }
    if (h.inputs.length === 0 && !h.text) return;
    void (async () => {
      try {
        await nb.flush();
        await NotesService.SendToToday(h.inputs, h.text?.title ?? "", h.text?.body ?? "");
        await nb.openDaily();
        toast({ title: "Added to today's note", tone: "success" });
      } catch (e) {
        toast({ title: "Couldn't add to today's note", description: toAppError(e).message, tone: "danger" });
      }
    })();
  });

  const openToday = useCallback(() => void nb.openDaily(), [nb]);
  const startNew = useCallback((f = folder) => setNewNote({ folder: f }), [folder]);
  useShortcut("Mod+Shift+D", openToday, { allowInInputs: true });
  useShortcut("Mod+N", () => startNew(), { allowInInputs: true });
  useCommands(
    [
      { id: "notes.today", title: "Open today's note", section: "Notebook", icon: "calendar-days", shortcut: "Mod+Shift+D", keywords: ["daily", "journal"], run: openToday },
      { id: "notes.new", title: "New note…", section: "Notebook", icon: "file-plus", shortcut: "Mod+N", keywords: ["create", "template"], run: () => startNew() },
    ],
    [openToday, startNew],
  );

  const toggle = (key: string) =>
    setPrefs((p) => ({ ...p, collapsed: p.collapsed.includes(key) ? p.collapsed.filter((k) => k !== key) : [...p.collapsed, key] }));

  const openLink = useCallback(
    (target: string, heading: string) => {
      const row = nb.resolve(target);
      if (row) {
        void nb.open(row.path, heading);
        return;
      }
      // A link to a note that doesn't exist yet makes it.
      const clean = target.replace(/\\/g, "/").replace(/\.md$/i, "");
      const at = clean.lastIndexOf("/");
      void nb.create(at < 0 ? folderOf(doc?.path ?? "") : clean.slice(0, at), at < 0 ? clean : clean.slice(at + 1), "blank");
    },
    [nb, doc?.path],
  );

  const onTag = useCallback(
    (tag: string) => {
      setFilter(`#${tag}`);
      setPrefs((p) => ({ ...p, tree: true }));
    },
    [setPrefs],
  );

  const moreItems = (): MenuItem[] => {
    const items: MenuItem[] = [
      { id: "rename", label: "Rename or move…", icon: "pencil", onSelect: () => setRenaming(true) },
      { id: "copy-text", label: "Copy the note's text", icon: "copy", onSelect: () => void copyText(editor.current?.getText() ?? "", { what: "the note" }) },
      { id: "copy-link", label: "Copy a [[link]] to it", icon: "link-2", onSelect: () => doc && void copyText(`[[${stemOf(doc.path)}]]`, { what: "the link" }) },
      { id: "versions", label: "Earlier versions…", icon: "history", tip: "A version is kept each time a save replaces the text, for 30 days", onSelect: () => setVersions(true) },
      { id: "trash", label: "Move to the Trash…", icon: "trash-2", onSelect: () => setTrashing(true) },
    ];
    return items;
  };

  const badge = STATE_BADGE[nb.saveState];
  const crumbs = doc ? doc.path.replace(/\.md$/i, "").split("/") : [];
  const row = doc ? list.notes?.find((n) => n.path === doc.path) : undefined;
  const cols = [showTree ? "clamp(180px, 22%, 240px)" : "", "minmax(0, 1fr)", showSide ? "clamp(200px, 24%, 260px)" : ""].filter(Boolean).join(" ");
  const run = (p: Promise<unknown>) => void p.catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));

  return (
    <div ref={setRoot} className={styles.root}>
      <ToolHeader className={styles.header} aria-label="Notebook">
        {doc && (
          <>
            <Badge tone={badge.tone} tip={badge.tip}>{badge.label}</Badge>
            <span className={styles.crumbs} data-tip={abs ? `${displayPath(abs)}\nIn your library's Notes folder` : "In your library's Notes folder"}>
              {crumbs.map((c, i) => (
                <span key={`${i}-${c}`} className={i === crumbs.length - 1 ? styles.crumbLast : styles.crumb}>
                  {i > 0 && <span className={styles.sep}>/</span>}
                  {c}
                </span>
              ))}
            </span>
          </>
        )}
        <span className={styles.spacer} />
        {doc && abs && (
          <span className={styles.fileActions}>
            <IconButton size="sm" icon="folder-open" label={revealLabel} data-tip="Show this note's file in its folder" onClick={() => run(LibraryService.RevealPath(abs))} />
            <IconButton size="sm" icon="external-link" label="Open" data-tip="Open this note in its default app" onClick={() => run(NotesService.OpenNote(doc.path))} />
            <IconButton
              size="sm"
              icon="download"
              label="Save a copy…"
              data-tip="Save a copy of this note somewhere else; the original stays"
              onClick={() =>
                run(
                  LibraryService.SaveCopy("", abs).then((dst) => {
                    if (dst) toast({ title: `Saved a copy to ${displayPath(dst)}`, tone: "success" });
                  }),
                )
              }
            />
          </span>
        )}
        <IconButton size="sm" icon="panel-left" label="Notes list" pressed={showTree} data-tip={showTree ? "Hide the list of notes" : "Show the list of notes"} onClick={() => setPrefs((p) => ({ ...p, tree: !showTree }))} />
        <IconButton size="sm" icon="panel-right" label="Links" pressed={showSide} data-tip={showSide ? "Hide backlinks and tags" : "Show backlinks and tags"} onClick={() => setPrefs((p) => ({ ...p, side: !showSide }))} />
        <Button size="sm" variant="secondary" icon="calendar-days" collapsible onClick={openToday} data-tip="Open today's note (made if it isn't there yet)">
          Today <Kbd combo="Mod+Shift+D" />
        </Button>
        {doc && <MenuButton size="sm" variant="ghost" label="More" icon="ellipsis" items={moreItems} tip="Rename, copy, earlier versions, Trash" />}
        <Button size="sm" variant="primary" icon="file-plus" onClick={() => startNew()} data-tip="Start a new note from a template (Ctrl/Cmd+N)">
          New note
        </Button>
      </ToolHeader>

      <div className={styles.body} style={{ gridTemplateColumns: cols }}>
        {showTree && (
          <div className={styles.tree}>
            <NoteTree
              list={list}
              current={doc?.path ?? ""}
              filter={filter}
              onFilter={setFilter}
              collapsed={collapsed}
              onToggle={toggle}
              onOpen={(p) => void nb.open(p)}
              onFolder={setFolder}
              onNew={() => startNew()}
            />
          </div>
        )}
        <main className={styles.main}>
          {nb.saveState === "conflict" && (
            <Banner
              tone="warn"
              title="This note changed on disk while you were editing it"
              action={
                <span className={styles.bannerActions}>
                  <Button size="sm" variant="secondary" onClick={() => void nb.resolveConflict("theirs")} data-tip="Throw away what you typed and show the file as it is now">Load theirs</Button>
                  <Button size="sm" variant="primary" onClick={() => void nb.resolveConflict("mine")} data-tip="Write what you typed; the other version stays in the earlier versions">Keep mine</Button>
                </span>
              }
            >
              Another program (or another window) saved it. Choose which version to keep.
            </Banner>
          )}
          {nb.saveState === "error" && (
            <Banner tone="danger" title="Couldn't save this note" action={<Button size="sm" variant="secondary" onClick={() => void nb.save()}>Try again</Button>}>
              {nb.saveError}
            </Banner>
          )}
          {nb.gone && (
            <Banner tone="warn" title="This note's file was moved or deleted outside Toolbox" action={<Button size="sm" variant="secondary" onClick={() => void nb.save()}>Save it again</Button>}>
              What you see is still here. Saving writes the file again.
            </Banner>
          )}
          {doc ? (
            <div className={styles.editor}>
              <Suspense fallback={<div className={styles.loading}><Spinner size={16} label="Opening the editor" /></div>}>
                <NoteEditor
                  handleRef={editor}
                  docKey={doc.path}
                  text={doc.text}
                  revision={doc.revision}
                  linksVersion={linksVersion}
                  resolveLink={nb.resolve}
                  rows={() => nb.rows}
                  onDirty={nb.markDirty}
                  onSaveNow={() => void nb.save()}
                  onBlur={() => void nb.flush()}
                  onOpenLink={openLink}
                  onOpenNote={(p) => void nb.open(p)}
                  onTag={onTag}
                  readOnly={nb.saveState === "conflict"}
                />
              </Suspense>
            </div>
          ) : (
            <EmptyState
              icon="notebook-pen"
              title="Your notes"
              body="Plain Markdown files in your library's Notes folder. Link them with [[double brackets]], tag them with #tags, and embed anything your tools made."
              action={
                <div className={styles.emptyActions}>
                  <Button variant="primary" icon="file-plus" onClick={() => startNew()}>New note</Button>
                  <Button variant="secondary" icon="calendar-days" onClick={openToday}>Today&apos;s note</Button>
                </div>
              }
            />
          )}
        </main>
        {showSide && (
          <div className={styles.side}>
            <BacklinksPanel hasNote={!!doc} linked={nb.backlinks} unlinked={nb.unlinked} onOpen={(p) => void nb.open(p)} tags={row?.tags ?? []} onTag={onTag} />
          </div>
        )}
      </div>

      {newNote && <NewNoteDialog folder={newNote.folder} onCreate={(f, t, tpl: TemplateId) => nb.create(f, t, tpl)} onClose={() => setNewNote(null)} />}
      {renaming && doc && <RenameDialog path={doc.path} onRename={(to) => nb.rename(doc.path, to)} onClose={() => setRenaming(false)} />}
      {versions && doc && <VersionsDialog path={doc.path} onRestore={nb.restore} onClose={() => setVersions(false)} />}
      <ConfirmDialog
        open={trashing && !!doc}
        title="Move this note to the Trash?"
        body={doc ? `${doc.title} goes to your ${revealLabel.includes("Finder") ? "Trash" : "Recycle Bin"}. Notes that link to it keep the link.` : ""}
        confirmLabel="Move to the Trash"
        tone="danger"
        onCancel={() => setTrashing(false)}
        onConfirm={() => {
          setTrashing(false);
          if (doc) void nb.trash(doc.path);
        }}
      />
    </div>
  );
}
