/**
 * Glam (Phase 25 SPEC §7): hundreds of cute looks for photos you already have. A bespoke "Candy" tool: the rail of
 * collections, the Stage with the photo in its look, a carousel of live thumbnails, Tweak for every layer, and the
 * exports (Save, Save all, Look grid, Make it move, Before / after, Photo strip). It never uses the camera.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, ClickIn, ClickInHost, ConfirmDialog, IconButton, MenuButton, ToolHeader, useClickIn, type MenuItem } from "@/components";
import { useCommands } from "@/lib/commands";
import { useEmbed, useToolHandoff } from "@/lib/embed";
import { openLibrary } from "@/lib/openLibrary";
import { useBeforePopOut } from "@/lib/popout";
import { useAppWindow } from "@/desktop/window/context";
import { useKeepAwake, useWindowDocument } from "@/desktop/window/hooks";
import { useShortcut, isEditableTarget, useWindowKey } from "@/lib/shortcuts";
import type { ToolViewProps } from "@/lib/toolActions";
import { isActive, useJobs } from "@/state/jobs";
import { DepsGate } from "../_kit/DepsGate";
import { LastExport } from "@/editor/export/LastExport";
import { addPaths, importLooks, exportLook, loadMine, loadRemembered, pickFiles, pickLibraryFiles, rememberNow, saveAll, saveSelected, startFollowing } from "./actions";
import { FORMATS } from "./exports";
import { forgetFaces, openPhoto } from "./media";
import { favouriteCurrent, mixNow, nudgeAmount, stepLook, stepRail } from "./nav";
import { MODULE_ID, baseName, useGlam } from "./store";
import { disposeThumbs } from "./thumbs";
import { Carousel } from "./ui/Carousel";
import { EmptyStage } from "./ui/EmptyStage";
import { ExportDialog, type DialogKind } from "./ui/ExportDialogs";
import { MadePanel, PhotosPanel } from "./ui/panels";
import { Rail } from "./ui/Rail";
import { Stage, TWEAK_ID } from "./ui/Stage";
import { MADE_ID, PHOTOS_ID, StackBar } from "./ui/StackBar";
import { TweakPanel } from "./ui/Tweak";
import { lookLabel } from "./doc";
import "./ui/tokens.css";
import styles from "./ui/glam.module.css";

/** Saves what the tool remembers shortly after anything it keeps changes. */
function useRemembered(): void {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const stop = useGlam.subscribe((s, prev) => {
      if (s.photos === prev.photos && s.docs === prev.docs && s.favourites === prev.favourites && s.recent === prev.recent && s.rail === prev.rail && s.mixWild === prev.mixWild) return;
      clearTimeout(t);
      t = setTimeout(() => void rememberNow(), 500);
    });
    return () => {
      stop();
      clearTimeout(t);
    };
  }, []);
  useBeforePopOut(MODULE_ID, rememberNow);
}

/** The keys of SPEC §7.4. Keys typed into fields, sliders, menus or dialogs belong to those. */
function useGlamKeys(): void {
  const { open } = useClickIn();
  const own = (t: EventTarget | null) =>
    t instanceof Element && !!t.closest("input[type=range], [role=slider], [role=dialog], [role=menu], [role=switch], select, [data-glam-own-keys]");
  useWindowKey(
    "keydown",
    (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target) || own(e.target)) return;
      if (!useGlam.getState().selected) return;
      switch (e.key) {
        case "ArrowLeft":
          return void (e.preventDefault(), stepLook(-1));
        case "ArrowRight":
          return void (e.preventDefault(), stepLook(1));
        case "ArrowUp":
          return void (e.preventDefault(), stepRail(-1));
        case "ArrowDown":
          return void (e.preventDefault(), stepRail(1));
        case "\\":
          if (!e.repeat) useGlam.getState().setCompare(true);
          return void e.preventDefault();
        case "[":
          return void (e.preventDefault(), nudgeAmount(-0.1));
        case "]":
          return void (e.preventDefault(), nudgeAmount(0.1));
        case "f":
        case "F":
          return void (e.preventDefault(), favouriteCurrent());
        case "m":
        case "M":
          return void (e.preventDefault(), mixNow());
        case "t":
        case "T":
          return void (e.preventDefault(), open(TWEAK_ID));
      }
    },
  );
  useWindowKey("keyup", (e) => {
    if (e.key === "\\") useGlam.getState().setCompare(false);
  });
  // A window that loses focus never sees the keyup, so "compare" must let go on its own.
  const winFocused = useAppWindow()?.focused !== false;
  useEffect(() => {
    if (!winFocused) useGlam.getState().setCompare(false);
  }, [winFocused]);
  useEffect(() => {
    const onBlur = () => useGlam.getState().setCompare(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);
}

function Body({ moduleId }: { moduleId: string }) {
  const embed = useEmbed();
  const photos = useGlam((s) => s.photos);
  const selected = useGlam((s) => s.selected);
  const doc = useGlam((s) => s.docs[s.selected]);
  const canUndo = useGlam((s) => (s.history[s.selected]?.past.length ?? 0) > 0);
  const canRedo = useGlam((s) => (s.history[s.selected]?.future.length ?? 0) > 0);
  const rail = useGlam((s) => s.rail);
  const format = useGlam((s) => s.format);
  const last = useGlam((s) => s.last);
  const mixWild = useGlam((s) => s.mixWild);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [forgetAll, setForgetAll] = useState(false);
  const { open } = useClickIn();

  // What is being made now: the first job this session started that is still running.
  const started = useGlam((s) => s.started);
  const activeId = useJobs((s) => started.find((x) => {
    const j = s.byId[x.jobId];
    return !!j && isActive(j);
  })?.jobId ?? "");
  const progress = useJobs((s) => (activeId ? (s.byId[activeId]?.progress ?? 0) : 0));
  const activeLabel = started.find((x) => x.jobId === activeId)?.label ?? "Saving";
  // The renders (Save, Make it move, …) are drawn in this window's webview: keep it awake until they finish.
  useKeepAwake(activeId ? activeLabel : null);

  useToolHandoff(moduleId, (h) => void addPaths(h.inputs));
  useRemembered();
  useGlamKeys();
  useWindowDocument(selected ? baseName(selected) : null);
  useEffect(() => {
    void loadMine();
    void loadRemembered();
    const stop = startFollowing();
    return () => {
      stop();
      disposeThumbs();
    };
  }, []);
  useEffect(() => {
    if (selected) void openPhoto(selected);
  }, [selected]);

  const hasLook = (doc?.stack.length ?? 0) > 0;
  const why = !selected ? "Add a photo first" : !hasLook ? "Pick a look first" : "";
  const save = () => {
    if (!why) void saveSelected(format);
  };
  useShortcut("Mod+S", save, { when: true });
  useShortcut("Mod+Z", () => useGlam.getState().undo());
  useShortcut(["Mod+Shift+Z", "Mod+Y"], () => useGlam.getState().redo());

  const openDialog = (k: DialogKind) => {
    if (why) return;
    if (k === "strip" && photos.length < 2) return;
    setDialog(k);
  };

  useCommands(
    [
      { id: "tool.addFiles", title: "Add photos…", section: "Actions", shortcut: "Mod+O", icon: "plus", run: () => void pickFiles() },
      { id: "glam.addFromLibrary", title: "Add photos from Library…", section: "Actions", icon: "folder-open", run: () => void pickLibraryFiles() },
      { id: "glam.next", title: "Glam: Next look", section: "Actions", shortcut: "ArrowRight", icon: "chevron-right", enabled: () => !!useGlam.getState().selected, run: () => stepLook(1) },
      { id: "glam.prev", title: "Glam: Previous look", section: "Actions", shortcut: "ArrowLeft", icon: "chevron-left", enabled: () => !!useGlam.getState().selected, run: () => stepLook(-1) },
      { id: "glam.nextCollection", title: "Glam: Next collection", section: "Actions", shortcut: "ArrowDown", icon: "chevron-down", enabled: () => !!useGlam.getState().selected, run: () => stepRail(1) },
      { id: "glam.prevCollection", title: "Glam: Previous collection", section: "Actions", shortcut: "ArrowUp", icon: "chevron-up", enabled: () => !!useGlam.getState().selected, run: () => stepRail(-1) },
      { id: "glam.compare", title: "Glam: Hold to compare with the original", section: "Actions", shortcut: "Backslash", icon: "eye", enabled: () => !!useGlam.getState().selected, run: () => undefined },
      { id: "glam.amountDown", title: "Glam: Amount −10 %", section: "Actions", shortcut: "[", icon: "sliders-horizontal", enabled: () => !!useGlam.getState().selected, run: () => nudgeAmount(-0.1) },
      { id: "glam.amountUp", title: "Glam: Amount +10 %", section: "Actions", shortcut: "]", icon: "sliders-horizontal", enabled: () => !!useGlam.getState().selected, run: () => nudgeAmount(0.1) },
      { id: "glam.favourite", title: "Glam: Favourite this look", section: "Actions", shortcut: "F", icon: "heart", enabled: () => hasLook, run: favouriteCurrent },
      { id: "glam.mix", title: "Glam: Mix a new look", section: "Actions", shortcut: "M", icon: "dices", enabled: () => !!useGlam.getState().selected, run: mixNow },
      { id: "glam.tweak", title: "Glam: Tweak this look", section: "Actions", shortcut: "T", icon: "sliders-horizontal", enabled: () => hasLook, run: () => open(TWEAK_ID) },
      { id: "glam.save", title: "Glam: Save this photo", section: "Actions", shortcut: "Mod+S", icon: "download", enabled: () => hasLook, run: save },
      { id: "glam.saveAll", title: "Glam: Save all photos", section: "Actions", icon: "download", enabled: () => photos.length > 0, run: () => void saveAll(format) },
      { id: "glam.grid", title: "Glam: Look grid…", section: "Actions", icon: "grid-3x3", enabled: () => hasLook, run: () => openDialog("grid") },
      { id: "glam.move", title: "Glam: Make it move…", section: "Actions", icon: "film", enabled: () => hasLook, run: () => openDialog("move") },
      { id: "glam.compareExport", title: "Glam: Before / after…", section: "Actions", icon: "columns-2", enabled: () => hasLook, run: () => openDialog("compare") },
      { id: "glam.strip", title: "Glam: Photo strip…", section: "Actions", icon: "images", enabled: () => hasLook && photos.length > 1, run: () => openDialog("strip") },
      { id: "glam.import", title: "Glam: Import look…", section: "Actions", icon: "download", run: () => void importLooks() },
      { id: "glam.exportLook", title: "Glam: Export look…", section: "Actions", icon: "arrow-up-to-line", enabled: () => hasLook, run: () => void exportLook() },
    ],
    [hasLook, photos.length, format, selected],
  );

  const saveItems = (): MenuItem[] => [
    { id: "all", label: "Save all photos", icon: "images", disabled: photos.length === 0, tip: "Every photo in its own look", onSelect: () => void saveAll(format) },
    { id: "grid", label: "Look grid…", icon: "grid-3x3", disabled: !!why, onSelect: () => openDialog("grid") },
    { id: "move", label: "Make it move…", icon: "film", disabled: !!why, onSelect: () => openDialog("move") },
    { id: "compare", label: "Before / after…", icon: "columns-2", disabled: !!why, onSelect: () => openDialog("compare") },
    { id: "strip", label: "Photo strip…", icon: "images", disabled: !!why || photos.length < 2, tip: photos.length < 2 ? "Add at least two photos" : "2 to 4 photos in one strip", onSelect: () => openDialog("strip") },
    ...FORMATS.map<MenuItem>((f) => ({ id: `fmt-${f.value}`, label: `${format === f.value ? "✓ " : ""}Save as: ${f.label}`, onSelect: () => useGlam.getState().setFormat(f.value) })),
  ];

  const moreItems = (): MenuItem[] => [
    { id: "add", label: "Add photos…", icon: "plus", onSelect: () => void pickFiles() },
    { id: "lib", label: "Add photos from Library…", icon: "folder-open", onSelect: () => void pickLibraryFiles() },
    { id: "imp", label: "Import look…", icon: "download", onSelect: () => void importLooks() },
    { id: "exp", label: "Export look…", icon: "arrow-up-to-line", disabled: !hasLook, onSelect: () => void exportLook() },
    { id: "forget", label: "Forget faces", icon: "eraser", tip: "Delete what Glam found in your photos (it is found again when you open them)", onSelect: () => setForgetAll(true) },
    { id: "show", label: "Open the Glam folder in the Library", icon: "folder-open", onSelect: () => openLibrary({ moduleId: MODULE_ID }) },
    { id: "clear", label: "Clear the photos", icon: "x", disabled: photos.length === 0, onSelect: () => useGlam.getState().clearPhotos() },
  ];

  const summary = useMemo(() => (doc ? lookLabel(doc) : ""), [doc]);

  return (
    <>
      <ToolHeader aria-label="Glam">
        <span className={styles.headName} data-tip={selected || "No photo yet"}>
          {selected ? baseName(selected) : "Glam"}
        </span>
        {summary && <span className={styles.headLook}>{summary}</span>}
        <IconButton size="sm" icon="undo-2" label="Undo" kbd="Mod+Z" aria-disabled={!canUndo || undefined} onClick={() => canUndo && useGlam.getState().undo()} />
        <IconButton size="sm" icon="redo-2" label="Redo" kbd="Mod+Shift+Z" aria-disabled={!canRedo || undefined} onClick={() => canRedo && useGlam.getState().redo()} />
        <span className={styles.headSpacer} />
        <MenuButton label="More" icon="ellipsis" variant="ghost" size="sm" data-tip="Add photos, import and export looks, forget faces" items={moreItems} />
        {activeId ? (
          <span className={styles.saving} role="status" aria-label={`${activeLabel}`}>
            {activeLabel}…
            <span className={styles.savingBar}>
              <span className={styles.savingFill} style={{ width: `${Math.round(progress * 100)}%` }} />
            </span>
            <Button size="sm" variant="secondary" onClick={() => void useJobs.getState().cancel(activeId)} data-tip="Stop saving">
              Cancel
            </Button>
          </span>
        ) : (
          <>
            <Button variant="primary" size="sm" icon="download" kbd="Mod+S" data-testid="glam-save" aria-disabled={!!why || undefined} data-tip={why || "Save this photo in its look to your Glam folder"} onClick={save}>
              Save
            </Button>
            <MenuButton label="More ways to save" icon="chevron-down" variant="ghost" size="sm" data-tip="Save all photos, a look grid, a moving photo, before / after or a photo strip" items={saveItems} />
          </>
        )}
      </ToolHeader>

      <div className={styles.gate}>
        <DepsGate moduleId={moduleId} />
      </div>

      {photos.length === 0 || !selected ? (
        <EmptyStage compact={!!embed} />
      ) : (
        <div className={styles.center}>
          <Stage />
          <div className={styles.bottom}>
            {rail === "mix" && (
              <div className={styles.mixBar}>
                <span>Wildness</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(mixWild * 100)}
                  aria-label="Mix wildness"
                  data-tip="Calm mixes use a few parts, wild ones use many"
                  onChange={(e) => useGlam.getState().setMixWild(Number(e.target.value) / 100)}
                />
                <Button size="sm" variant="secondary" icon="dices" kbd="M" onClick={mixNow}>
                  Roll again
                </Button>
              </div>
            )}
            <StackBar />
            {last && (
              <div className={styles.lastRow}>
                <LastExport path={last.path} outputId={last.outputId} moduleId={MODULE_ID} label={last.label} onDismiss={() => useGlam.getState().setLast(null)} />
              </div>
            )}
            <Carousel />
          </div>
        </div>
      )}

      <ClickIn headless id={TWEAK_ID} icon="sliders-horizontal" title="Tweak" width={400}>
        <TweakPanel />
      </ClickIn>
      <ClickIn headless id={PHOTOS_ID} icon="images" title="Photos" width={360}>
        <PhotosPanel />
      </ClickIn>
      <ClickIn headless id={MADE_ID} icon="check" title="Made" width={420}>
        <MadePanel />
      </ClickIn>

      {dialog && <ExportDialog kind={dialog} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={forgetAll}
        title="Forget what Glam found in your photos?"
        body="Face data is deleted from this computer's cache. Your photos aren't touched, and the faces are found again when you open them."
        confirmLabel="Forget faces"
        tone="danger"
        onCancel={() => setForgetAll(false)}
        onConfirm={() => {
          setForgetAll(false);
          void forgetFaces("");
        }}
      />
    </>
  );
}

function Shell({ moduleId }: { moduleId: string }) {
  const has = useGlam((s) => s.photos.length > 0);
  return (
    <div data-design="glam" style={{ height: "100%", minHeight: 0 }}>
      <ClickInHost className={styles.root}>
        {has && <Rail />}
        <div className={styles.center} style={{ position: "relative" }}>
          <Body moduleId={moduleId} />
        </div>
      </ClickInHost>
    </div>
  );
}

export default function GlamView({ moduleId }: ToolViewProps) {
  return <Shell moduleId={moduleId} />;
}
