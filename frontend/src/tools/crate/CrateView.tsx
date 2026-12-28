import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Banner, Button, DropZone, Icon, MenuButton, TextField, ToolHeader, toast, type MenuItem } from "@/components";
import {
  CrateAction,
  CrateDest,
  CratePackFormat,
  CrateService,
  FilesService,
  JobStatus,
  LibraryService,
  type CrateListing,
  type CrateOptions,
  type FileInfo,
} from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { displayPath } from "@/lib/displayPath";
import { useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { formatBytes } from "@/lib/format";
import { useShortcut } from "@/lib/shortcuts";
import { useJobs } from "@/state/jobs";
import { submitJobs } from "@/tools/_kit/enqueue";
import type { ToolViewProps } from "../index";
import { Activity, type Tracked } from "./Activity";
import { Contents, PROGRAM_TIP } from "./Contents";
import { PackPanel } from "./PackPanel";
import { PasswordDialog } from "./PasswordDialog";
import { ARCHIVE_EXTENSIONS, DEFAULT_CRATE_OPTIONS, baseName, formatLabel, passwordProblem } from "./options";
import { NO_SELECTION, buildTree, clickSelect, entriesToUnpack, flatten, folderPaths, listText, selectAll, selectionTotals, type Selection } from "./tree";
import styles from "./CrateView.module.css";

const ARCHIVE_EXTS: string[] = [...ARCHIVE_EXTENSIONS];
const MAX_TRACKED = 4;

interface Ask {
  path: string;
  problem: "needed" | "wrong";
  busy: boolean;
}

const fail = (e: unknown) => toast({ title: toAppError(e).message, tone: "danger" });

/**
 * Brings up a file Crate unpacked for a peek. The app has no "open this path in its default app" call
 * (LibraryService.Open takes an output id), so for now it is shown selected in its folder.
 */
async function showPeeked(path: string): Promise<void> {
  await LibraryService.RevealPath(path);
}

export default function CrateView({ moduleId }: ToolViewProps) {
  const [listing, setListing] = useState<CrateListing | null>(null);
  const [passwordRef, setPasswordRef] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const [packMode, setPackMode] = useState(false);
  const [packFiles, setPackFiles] = useState<FileInfo[]>([]);
  const [packFormat, setPackFormat] = useState<CratePackFormat>(CratePackFormat.PackZip);
  const [packName, setPackName] = useState("");
  const [packing, setPacking] = useState(false);
  const [tracked, setTracked] = useState<Tracked[]>([]);
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const [cursor, setCursor] = useState<string | null>(null);

  // Passwords are references into Go's memory; they are dropped when the archive closes (or once the jobs that need them are done).
  const refsToDrop = useRef(new Set<string>());
  const activeIds = tracked.map((t) => t.id).join(",");
  const anyActive = useJobs((s) => tracked.some((t) => s.byId[t.id] && (s.byId[t.id]?.status === JobStatus.JobQueued || s.byId[t.id]?.status === JobStatus.JobRunning)));
  const flushRefs = useCallback(() => {
    for (const ref of refsToDrop.current) void CrateService.ForgetPassword(ref);
    refsToDrop.current.clear();
  }, []);
  useEffect(() => {
    if (!anyActive) flushRefs();
  }, [anyActive, activeIds, flushRefs]);
  useEffect(() => () => flushRefs(), [flushRefs]);
  const dropRef = useCallback(
    (ref: string) => {
      if (ref === "") return;
      refsToDrop.current.add(ref);
      if (!anyActive) flushRefs();
    },
    [anyActive, flushRefs],
  );

  const tree = useMemo(() => buildTree(listing?.entries ?? []), [listing]);
  const rows = useMemo(() => flatten(tree.roots, expanded, filter), [tree, expanded, filter]);
  const order = useMemo(() => rows.map((r) => r.node.path), [rows]);
  const toUnpack = useMemo(() => entriesToUnpack(selection.selected, tree.byPath), [selection, tree]);
  const totals = useMemo(() => selectionTotals(toUnpack, tree.byPath), [toUnpack, tree]);

  const closeArchive = useCallback(() => {
    dropRef(passwordRef);
    setPasswordRef("");
    setListing(null);
    setFilter("");
    setSelection(NO_SELECTION);
    setCursor(null);
    setOpenError("");
  }, [dropRef, passwordRef]);

  const install = useCallback((l: CrateListing, ref: string) => {
    const t = buildTree(l.entries ?? []);
    setListing(l);
    setPasswordRef(ref);
    setFilter("");
    setSelection(NO_SELECTION);
    setCursor(null);
    // A single top folder opens by itself.
    setExpanded(t.roots.length === 1 && t.roots[0]?.dir ? new Set([t.roots[0].path]) : new Set());
    setPackMode(false);
  }, []);

  const openArchive = useCallback(
    async (path: string) => {
      setOpening(true);
      setOpenError("");
      try {
        const l = await CrateService.List(path, "");
        if (l.needsPassword && (l.entries?.length ?? 0) === 0) {
          setAsk({ path, problem: "needed", busy: false });
          return;
        }
        dropRef(passwordRef);
        install(l, "");
      } catch (e) {
        const err = toAppError(e);
        const p = passwordProblem(err);
        if (p) setAsk({ path, problem: p, busy: false });
        else {
          setOpenError(err.message);
          toast({ title: err.message, description: err.hint, tone: "danger" });
        }
      } finally {
        setOpening(false);
      }
    },
    [dropRef, install, passwordRef],
  );

  const submitPassword = useCallback(
    async (password: string) => {
      if (!ask) return;
      setAsk({ ...ask, busy: true });
      let ref = "";
      try {
        ref = await CrateService.SetPassword(password);
        const l = await CrateService.List(ask.path, ref);
        if (l.needsPassword && (l.entries?.length ?? 0) === 0) throw Object.assign(new Error("wrong"), { code: "validation", message: "wrong", fields: { password: "wrong" } });
        if (ref !== passwordRef) dropRef(passwordRef);
        install(l, ref);
        setAsk(null);
      } catch (e) {
        if (ref !== "") void CrateService.ForgetPassword(ref);
        const err = toAppError(e);
        const p = passwordProblem(err);
        if (p) setAsk({ ...ask, problem: p === "needed" ? "wrong" : p, busy: false });
        else {
          setAsk(null);
          fail(e);
        }
      }
    },
    [ask, dropRef, install, passwordRef],
  );

  const addPack = useCallback(async (paths: string[]) => {
    try {
      const infos = (await FilesService.Stat(paths)) ?? [];
      const fresh = infos.filter((i) => i.exists);
      if (fresh.length === 0) return;
      setPackFiles((cur) => {
        const have = new Set(cur.map((f) => f.path));
        return [...cur, ...fresh.filter((f) => !have.has(f.path))];
      });
      setPackMode(true);
    } catch (e) {
      fail(e);
    }
  }, []);

  // Dropped, pasted or sent files: a lone archive opens; anything else is packed.
  useToolHandoff(moduleId, (h) => {
    void (async () => {
      const paths = h.inputs;
      if (paths.length === 0) return;
      const flags = await Promise.all(paths.map((p) => CrateService.IsArchive(p).catch(() => false)));
      if (flags.every(Boolean)) {
        const [first] = paths;
        if (first) {
          if (paths.length > 1) toast({ title: `Opened ${baseName(first)}`, description: "Crate opens one archive at a time.", tone: "success" });
          await openArchive(first);
        }
      } else {
        closeArchive();
        await addPack(paths);
      }
    })();
  });

  const pickArchive = useCallback(async () => {
    try {
      const [first] = (await FilesService.PickWith("Open an archive", ARCHIVE_EXTS, false)) ?? [];
      if (first) await openArchive(first);
    } catch (e) {
      fail(e);
    }
  }, [openArchive]);

  const pickPack = useCallback(async () => {
    try {
      const paths = (await FilesService.PickWith("Choose files to pack", null, true)) ?? [];
      if (paths.length > 0) {
        closeArchive();
        await addPack(paths);
      }
    } catch (e) {
      fail(e);
    }
  }, [addPack, closeArchive]);

  const pickPackFolder = useCallback(async () => {
    try {
      const dir = await FilesService.PickFolder("Choose a folder to pack");
      if (dir) {
        closeArchive();
        await addPack([dir]);
      }
    } catch (e) {
      fail(e);
    }
  }, [addPack, closeArchive]);

  const track = useCallback((ids: string[], action: CrateAction, source: string) => {
    setTracked((cur) => [...ids.map((id) => ({ id, action, source })), ...cur].slice(0, MAX_TRACKED));
  }, []);

  const run = useCallback(
    async (inputs: string[], patch: Partial<CrateOptions>) => {
      const opts: CrateOptions = { ...DEFAULT_CRATE_OPTIONS, passwordRef, ...patch };
      const res = await submitJobs(() => CrateService.Enqueue(inputs, opts), inputs, ["archive", "archives"]);
      if (res.ok) track(res.jobIds, opts.action, inputs[0] ?? "");
      return res.ok;
    },
    [passwordRef, track],
  );

  const unpack = useCallback(
    (patch: Partial<CrateOptions> = {}) => {
      if (listing) void run([listing.path], { action: CrateAction.ActionExtract, ...patch });
    },
    [listing, run],
  );

  const unpackTo = useCallback(async () => {
    try {
      const folder = await FilesService.PickFolder("Unpack into");
      if (folder) unpack({ dest: CrateDest.DestFolder, folder, entries: toUnpack });
    } catch (e) {
      fail(e);
    }
  }, [toUnpack, unpack]);

  const runPack = useCallback(async () => {
    setPacking(true);
    const ok = await run(
      packFiles.map((f) => f.path),
      { action: CrateAction.ActionPack, packFormat, packName: packName.trim(), passwordRef: "" },
    );
    setPacking(false);
    if (ok) {
      setPackFiles([]);
      setPackName("");
    }
  }, [packFiles, packFormat, packName, run]);

  const copyList = useCallback(() => {
    if (!listing) return;
    void navigator.clipboard?.writeText(listText(listing.entries ?? [])).then(
      () => toast({ title: "Copied the list of files", tone: "success" }),
      fail,
    );
  }, [listing]);

  const saveList = useCallback(() => {
    if (!listing) return;
    void FilesService.SaveText(`${listing.name} contents.txt`, listText(listing.entries ?? [])).then((dst) => {
      if (dst) toast({ title: `Saved the list to ${displayPath(dst)}`, tone: "success" });
    }, fail);
  }, [listing]);

  const openRow = useCallback(
    async (node: { dir: boolean; path: string; program: boolean; skip: string; name: string }) => {
      if (node.dir) {
        setExpanded((cur) => {
          const next = new Set(cur);
          if (next.has(node.path)) next.delete(node.path);
          else next.add(node.path);
          return next;
        });
        return;
      }
      if (node.program) {
        toast({ title: "Unpack it first: Crate never opens programs", description: PROGRAM_TIP, tone: "warn" });
        return;
      }
      if (node.skip) {
        toast({ title: `${node.name} is never unpacked`, description: node.skip, tone: "warn" });
        return;
      }
      if (!listing) return;
      try {
        const path = await CrateService.Peek(listing.path, node.path, passwordRef);
        await showPeeked(path);
      } catch (e) {
        const err = toAppError(e);
        const p = passwordProblem(err);
        if (p) setAsk({ path: listing.path, problem: p, busy: false });
        else fail(e);
      }
    },
    [listing, passwordRef],
  );

  const toggle = useCallback((path: string) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const onClickRow = useCallback(
    (path: string, mods: { shift: boolean; ctrl: boolean }) => {
      setSelection((sel) => clickSelect(sel, order, path, mods));
      setCursor(path);
    },
    [order],
  );

  const onMove = useCallback(
    (path: string, shift: boolean) => {
      setSelection((sel) => clickSelect(sel, order, path, { shift, ctrl: false }));
      setCursor(path);
    },
    [order],
  );

  const archiveOpen = listing !== null;
  useShortcut("Mod+A", () => setSelection(selectAll(order)), { when: archiveOpen });
  useShortcut("Escape", () => setSelection(NO_SELECTION), { when: archiveOpen && selection.selected.size > 0 });
  useCommands(
    [
      { id: "tool.addFiles", title: "Open an archive…", section: "Actions", shortcut: "Mod+O", icon: "archive", run: () => void pickArchive() },
      { id: "crate.pack", title: "Crate: Pack files…", section: "Actions", icon: "archive", run: () => void pickPack() },
    ],
    [pickArchive, pickPack],
  );

  const dismiss = useCallback((id: string) => setTracked((cur) => cur.filter((t) => t.id !== id)), []);

  const moreItems = (): MenuItem[] => [
    { id: "to", label: "Unpack to…", icon: "folder-open", tip: "Choose the folder to unpack into", onSelect: () => void unpackTo() },
    { id: "beside", label: "Unpack next to the archive", icon: "folder", tip: "Unpack into a new folder beside the archive", onSelect: () => unpack({ dest: CrateDest.DestBeside, entries: toUnpack }) },
    { id: "copy", label: "Copy list of files", icon: "copy", onSelect: copyList },
    { id: "save", label: "Save list of files…", icon: "save", onSelect: saveList },
    { id: "expand", label: "Open every folder", icon: "folder-tree", onSelect: () => setExpanded(new Set(folderPaths(tree.byPath))) },
    { id: "pack", label: "Pack files instead…", icon: "archive", onSelect: () => void pickPack() },
    { id: "close", label: "Close archive", icon: "x", onSelect: closeArchive },
  ];

  const passwordDialog = ask ? (
    <PasswordDialog
      name={baseName(ask.path)}
      problem={ask.problem}
      busy={ask.busy}
      onSubmit={(pw) => void submitPassword(pw)}
      onClose={() => setAsk(null)}
    />
  ) : null;

  // ---- Archive open ----
  if (listing) {
    const entriesCount = listing.entries?.length ?? 0;
    const meta = [
      formatLabel(listing.format),
      `${formatBytes(listing.size)} → ${formatBytes(listing.unpacked)}`,
      `${listing.files.toLocaleString()} ${listing.files === 1 ? "file" : "files"}${listing.folders > 0 ? `, ${listing.folders.toLocaleString()} ${listing.folders === 1 ? "folder" : "folders"}` : ""}`,
    ].join(" · ");
    const selCount = toUnpack.length;
    return (
      <div className={styles.root}>
        <ToolHeader aria-label="Crate">
          <Icon name="archive" size={16} className={styles.headIcon} />
          <span className={styles.headTitle} data-tip={displayPath(listing.path)}>
            {listing.name}
          </span>
          <span className={styles.headMeta} data-tip={meta}>
            {meta}
          </span>
          <span className={styles.grow} />
          <Button size="sm" variant="secondary" icon="shield-check" collapsible data-tip="Read every file in the archive and check it is not damaged. Nothing is written." onClick={() => void run([listing.path], { action: CrateAction.ActionTest })}>
            Test
          </Button>
          <Button size="sm" variant="primary" icon="download" data-tip="Unpack everything into a new folder in your library" onClick={() => unpack()}>
            Unpack all
          </Button>
          <MenuButton size="sm" variant="ghost" icon="ellipsis" label="More" tip="Unpack elsewhere, copy the list, close" items={moreItems} />
        </ToolHeader>

        {listing.encrypted && passwordRef === "" && (
          <Banner
            tone="warn"
            title="Some files need a password"
            action={
              <Button size="sm" variant="secondary" icon="lock" onClick={() => setAsk({ path: listing.path, problem: "needed", busy: false })}>
                Enter password
              </Button>
            }
          >
            The names are visible, but unpacking the locked files (marked with a padlock) needs the password.
          </Banner>
        )}
        {listing.truncated && (
          <Banner tone="info" title="Only the first part is listed">
            This archive has more than {entriesCount.toLocaleString()} entries. Unpack all still unpacks everything.
          </Banner>
        )}
        {listing.comment !== "" && <p className={styles.comment} data-tip="The archive's own comment">{listing.comment}</p>}

        <Activity tracked={tracked} onDismiss={dismiss} />

        <div className={styles.bar}>
          <TextField
            size="sm"
            icon="search"
            aria-label="Filter files"
            placeholder="Filter files"
            wrapperClassName={styles.filter}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <span className={styles.grow} />
          {selCount > 0 && (
            <span className={styles.sel} data-tip="What is selected">
              {totals.files.toLocaleString()} {totals.files === 1 ? "file" : "files"} · {formatBytes(totals.bytes)}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            disabled={selCount === 0}
            data-tip={selCount === 0 ? "Select files or folders first (click, Shift-click, Ctrl-click or Ctrl+A)" : "Unpack only what is selected"}
            onClick={() => unpack({ entries: toUnpack })}
          >
            Unpack selected
          </Button>
        </div>

        <Contents
          rows={rows}
          selected={selection.selected}
          expanded={expanded}
          cursor={cursor}
          filtering={filter.trim() !== ""}
          onToggle={toggle}
          onClickRow={onClickRow}
          onOpenRow={(n) => void openRow(n)}
          onMove={onMove}
          empty={filter.trim() !== "" ? "No file matches that" : "This archive is empty"}
        />
        {passwordDialog}
      </div>
    );
  }

  // ---- Pack ----
  if (packMode || packFiles.length > 0) {
    return (
      <div className={styles.root}>
        <ToolHeader aria-label="Crate">
          <Icon name="archive" size={16} className={styles.headIcon} />
          <span className={styles.headTitle}>Pack files</span>
          <span className={styles.grow} />
          <Button size="sm" variant="secondary" icon="folder-open" onClick={() => void pickArchive()}>
            Open an archive…
          </Button>
        </ToolHeader>
        <Activity tracked={tracked} onDismiss={dismiss} />
        <PackPanel
          files={packFiles}
          format={packFormat}
          name={packName}
          busy={packing}
          onFormat={setPackFormat}
          onName={setPackName}
          onRemove={(p) => setPackFiles((cur) => cur.filter((f) => f.path !== p))}
          onClear={() => {
            setPackFiles([]);
            setPackMode(false);
          }}
          onAddFiles={() => void pickPack()}
          onAddFolder={() => void pickPackFolder()}
          onAddFromLibrary={(paths) => void addPack(paths)}
          onPack={() => void runPack()}
        />
        {passwordDialog}
      </div>
    );
  }

  // ---- Empty ----
  return (
    <div className={styles.root}>
      <div className={styles.empty}>
        <DropZone id="crate-drop" tool="crate" label="Drop an archive to look inside" hint="RAR, ZIP, 7z and tar open here. Drop other files to pack them." className={styles.drop}>
          <div className={styles.emptyGroup}>
            <Button variant="primary" icon="folder-open" loading={opening} onClick={() => void pickArchive()}>
              Open an archive
            </Button>
            <FromLibraryButton size="md" exts={ARCHIVE_EXTS} multiple={false} label="Archive from Library…" onPick={(p) => p[0] && void openArchive(p[0])} />
          </div>
          <div className={styles.emptyGroup}>
            <Button variant="secondary" icon="archive" onClick={() => void pickPack()}>
              Pack files
            </Button>
            <FromLibraryButton size="md" multiple label="Files from Library…" onPick={(p) => void addPack(p)} />
          </div>
          {openError !== "" && <p className={styles.error}>{openError}</p>}
        </DropZone>
        <Activity tracked={tracked} onDismiss={dismiss} />
      </div>
      {passwordDialog}
    </div>
  );
}
