/**
 * Flipbook (Phase 22): the shelf and the two-screen studio, in Flipbook's own
 * design language (SPEC §0.1, §3). Studio mode (F) makes the tool's window full
 * screen (Phase 28 §11.5). Dropped,
 * pasted and sent files arrive as hand-offs (photos, a video or a `.flipbook`
 * file); the palette and Mod+O get Flipbook's commands.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import { useFullscreen } from "@/desktop/window/hooks";
import { FilesService } from "@/lib/api";
import { useCommands } from "@/lib/commands";
import { useIsEmbedded, useToolHandoff } from "@/lib/embed";
import { toAppError } from "@/lib/errors";
import { useMediaQuery } from "@/lib/media";
import { useShortcut } from "@/lib/shortcuts";
import type { ToolViewProps } from "@/lib/toolActions";
import { addPhotoFrames, closeFlipbook, deleteFrames, flushNow, goTo, newFrame, openFlipbook } from "./actions";
import { classify, createImportBook, createShootBook, IMAGE_EXTS, importPackage, importPhotos, importVideo, photosLabel } from "./intake";
import { Shelf, VideoDialog, type VideoChoice } from "./Shelf";
import { popOutStage, Studio } from "./Studio";
import { useFlipbook } from "./store";
import { Button, Dialog } from "./ui";
import { flipbookWorkspace as ws } from "./workspace";
import "./ui/tokens.css";
import styles from "./FlipbookView.module.css";

export default function FlipbookView(_props: ToolViewProps) {
  ws.useHost();
  const id = useFlipbook((s) => s.id);
  const embedded = useIsEmbedded();
  const [fullFlag, setFull] = useFullscreen();
  const studio = fullFlag && !embedded;
  // Both hooks always run (a short-circuit would change the hook order when the width crosses).
  const narrowW = useMediaQuery("(max-width: 1099px)");
  const shortH = useMediaQuery("(max-height: 659px)");
  const compact = narrowW || shortH;
  const [busy, setBusy] = useState("");
  const [intent, setIntent] = useState<"new" | "">("");
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [video, setVideo] = useState("");
  const openRef = useRef(id);
  openRef.current = id;

  const toggleStudio = useCallback(() => {
    if (!embedded) setFull(!fullFlag);
  }, [embedded, fullFlag, setFull]);
  useShortcut("f", toggleStudio, { when: !id });

  const fail = (what: string) => (e: unknown) => toast({ tone: "danger", title: what, description: toAppError(e).message });

  const openProject = useCallback(async (pid: string, name: string, extra?: { shoot?: boolean; export?: boolean }) => {
    setBusy("Opening…");
    try {
      await openFlipbook(pid, name);
      if (extra?.shoot) useFlipbook.getState().patch({ shootOpen: true });
      if (extra?.export) useFlipbook.getState().patch({ exportOpen: true });
    } catch (e) {
      fail("Couldn't open the flipbook")(e);
    } finally {
      setBusy("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reportSkipped = (skipped: { path: string; reason: string }[]) => {
    if (skipped.length) toast({ tone: "warn", title: `${skipped.length} file${skipped.length === 1 ? "" : "s"} skipped`, description: skipped.map((s) => `${s.path.split(/[\\/]/).pop()}: ${s.reason}`).join("\n") });
  };

  /** Photos into the open flipbook (after the current frame) or into a new one. */
  const addPhotos = useCallback(async (paths: string[], into: "new" | "open") => {
    setBusy(`Adding ${photosLabel(paths.length)}…`);
    try {
      let pid = openRef.current;
      let fresh = false;
      if (into === "new" || !pid) {
        const b = await createImportBook("Photo flipbook", 8);
        pid = b.id;
        fresh = true;
        const r = await importPhotos(pid, paths);
        await openFlipbook(pid, b.name);
        await addPhotoFrames(r.frames.map((f) => f.photoId), "photo", 1, 0);
        if (r.frames.length) {
          goTo(0);
          await deleteFrames(); // the blank first frame a new flipbook starts with
          goTo(0);
        }
        reportSkipped(r.skipped);
      } else {
        const r = await importPhotos(pid, paths);
        await addPhotoFrames(r.frames.map((f) => f.photoId), "photo", 1);
        reportSkipped(r.skipped);
      }
      void fresh;
    } catch (e) {
      fail("Couldn't add the photos")(e);
    } finally {
      setBusy("");
    }
  }, []);

  const addVideo = useCallback(async (c: VideoChoice) => {
    setBusy("Reading the video…");
    try {
      const into = openRef.current;
      const pid = into || (await createImportBook("Video flipbook", 12)).id;
      const r = await importVideo(pid, c.path, { startMs: c.startMs, endMs: c.endMs, every: c.every, as: c.as });
      if (!into) {
        await openFlipbook(pid, "Video flipbook");
        await addPhotoFrames(r.frames.map((f) => f.photoId), c.as, 1, 0);
        goTo(0);
        await deleteFrames();
        goTo(0);
      } else await addPhotoFrames(r.frames.map((f) => f.photoId), c.as, 1);
      reportSkipped(r.skipped);
    } catch (e) {
      fail("Couldn't read the video")(e);
    } finally {
      setBusy("");
    }
  }, []);

  const openPackage = useCallback(async (path: string) => {
    setBusy("Opening the flipbook file…");
    try {
      const r = await importPackage(path);
      reportSkipped(r.skipped);
      if (r.project) await openFlipbook(r.project, path.split(/[\\/]/).pop()?.replace(/\.flipbook$/i, "") ?? "");
    } catch (e) {
      fail("Couldn't open the flipbook file")(e);
    } finally {
      setBusy("");
    }
  }, []);

  // Dropped, pasted or sent files.
  useToolHandoff("flipbook", (h) => {
    // A saved flipbook (Handoff.project): open it like a shelf pick.
    if (h.project?.id) {
      void (async () => {
        if (openRef.current && openRef.current !== h.project?.id) await closeFlipbook();
        if (openRef.current !== h.project?.id) await openProject(h.project?.id ?? "", "");
      })();
      return;
    }
    const k = classify(h.inputs);
    if (k.packages[0]) void openPackage(k.packages[0]);
    else if (k.videos[0]) setVideo(k.videos[0]);
    else if (k.images.length) {
      if (openRef.current) setConfirm(k.images);
      else void addPhotos(k.images, "new");
    }
  });

  const newFlipbook = useCallback(async () => {
    if (openRef.current) await closeFlipbook();
    setIntent("new");
  }, []);

  useCommands(
    [
      { id: "flipbook.new", title: "New flipbook", section: "Flipbook", icon: "book-open", run: () => void newFlipbook() },
      {
        id: "flipbook.shoot",
        title: "Shoot stop-motion",
        section: "Flipbook",
        icon: "camera",
        run: () =>
          void (async () => {
            if (openRef.current) await closeFlipbook();
            const b = await createShootBook();
            await openProject(b.id, b.name, { shoot: true });
          })().catch(fail("Couldn't start a stop-motion")),
      },
      { id: "flipbook.export", title: "Export flipbook", section: "Flipbook", icon: "download", shortcut: "Mod+E", enabled: () => !!useFlipbook.getState().doc, run: () => useFlipbook.getState().patch({ exportOpen: true }) },
      { id: "flipbook.play", title: "Play or stop the flipbook", section: "Flipbook", icon: "play", shortcut: "Space", enabled: () => !!useFlipbook.getState().doc, run: () => useFlipbook.getState().setPlaying(!useFlipbook.getState().playing) },
      { id: "flipbook.frame", title: "New frame", section: "Flipbook", icon: "plus", shortcut: "N", enabled: () => !!useFlipbook.getState().doc, run: () => void newFrame() },
      { id: "flipbook.onion", title: "Toggle onion skin", section: "Flipbook", icon: "layers", shortcut: "O", enabled: () => !!useFlipbook.getState().doc, run: () => useFlipbook.getState().patch({ onionOn: !useFlipbook.getState().onionOn }) },
      { id: "flipbook.popout", title: "Pop out the Stage", section: "Flipbook", icon: "picture-in-picture-2", enabled: () => !!useFlipbook.getState().doc, run: () => void popOutStage() },
      {
        id: "tool.addFiles",
        title: "Add photos as frames…",
        section: "Actions",
        shortcut: "Mod+O",
        icon: "plus",
        run: () =>
          void FilesService.PickWith("Pick photos for the frames", [...IMAGE_EXTS], true).then((p) => {
            if (!p || !p.length) return;
            if (openRef.current) setConfirm(p);
            else void addPhotos(p, "new");
          }),
      },
    ],
    [],
  );

  // Leaving the tool saves; the document stays open for when you come back.
  useEffect(
    () => () => {
      if (useFlipbook.getState().doc) void flushNow().catch(() => undefined);
    },
    [],
  );

  return (
    <div className={styles.host} data-design="flipbook">
      {id ? (
        <Studio projectId={id} embedded={embedded} onBack={() => undefined} />
      ) : (
        <Shelf
          onOpen={(pid, name, extra) => void openProject(pid, name, extra)}
          onPhotos={(p) => void addPhotos(p, "new")}
          onVideo={(c) => void addVideo(c)}
          onPackage={(p) => void openPackage(p)}
          studio={studio}
          onToggleStudio={toggleStudio}
          compact={compact}
          intent={intent}
          onIntentDone={() => setIntent("")}
          busy={busy}
        />
      )}
      {id && busy ? (
        <div className={styles.busy} role="status">
          {busy}
        </div>
      ) : null}
      {confirm ? (
        <Dialog
          title={`Add ${photosLabel(confirm.length)} as frames?`}
          width={380}
          onClose={() => setConfirm(null)}
          actions={
            <>
              <Button tip="Close without adding" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                tip="Add one frame per photo after the current frame"
                variant="primary"
                onClick={() => {
                  const p = confirm;
                  setConfirm(null);
                  void addPhotos(p, "open");
                }}
              >
                Add {photosLabel(confirm.length)}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }}>They go in after the frame you're on.</p>
        </Dialog>
      ) : null}
      {video ? (
        <VideoDialog
          path={video}
          onClose={() => setVideo("")}
          onStart={(c) => {
            setVideo("");
            void addVideo(c);
          }}
        />
      ) : null}
    </div>
  );
}
