/**
 * The studio: two screens (Stage and Desk) with the hinge between them, the
 * reel underneath, the Sound drawer above it and Shoot mode in place of the
 * Desk. Layouts (SPEC §3.2): side by side (default from 1.3:1), stacked, Desk
 * only (hold V to peek) and Stage in a window. Studio mode hides the shell's
 * sidebar and top bar and shows the header in a hover strip.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import { ToolHeader } from "@/components";
import { cx } from "@/components/cx";
import { useFullscreen, useWindowDocument } from "@/desktop/window/hooks";
import { toAppError } from "@/lib/errors";
import { useMediaQuery } from "@/lib/media";
import { useBeforePopOut } from "@/lib/popout";
import { useElementSize } from "@/lib/useElementSize";
import { closeWindow, partWindowKey, popOutPart } from "@/lib/windows";
import { useUI } from "@/state/ui";
import { useWindowOpen } from "@/state/windows";
import { captureFrame, chooseLayout, closeFlipbook, flushNow, removeMissingPhotos } from "./actions";
import { onMissingPhotos } from "./compose";
import { Desk } from "./Desk";
import { autoLayout } from "./doc";
import { getDesk } from "./deskApi";
import { HeaderContent } from "./Header";
import { Hinge } from "./Hinge";
import { useStudioKeys } from "./keys";
import { PanelBar } from "./Panels";
import { Reel } from "./Reel";
import { StagePreview } from "./StagePreview";
import { useStamps } from "./stamps";
import { useFlipbook } from "./store";
import { InkTray, ToolTray } from "./Trays";
import { Button, Dialog, ui } from "./ui";
import { ExportSheet } from "./panels/ExportSheet";
import { ShootMode } from "./shoot/ShootMode";
import { SoundDrawer } from "./sound/SoundDrawer";
import "./ui/tokens.css";
import styles from "./studio.module.css";

export const STAGE_PART = "flipbook.stage";

/** Announces frame changes politely, at most every 500 ms. */
function LiveFrame() {
  const frame = useFlipbook((s) => s.frameIndex);
  const total = useFlipbook((s) => s.doc?.frames.length ?? 0);
  const [text, setText] = useState("");
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, 500 - (Date.now() - last.current));
    const t = setTimeout(() => {
      last.current = Date.now();
      setText(`Frame ${frame + 1} of ${total}`);
    }, wait);
    return () => clearTimeout(t);
  }, [frame, total]);
  return (
    <div className={styles.srOnly} role="status" aria-live="polite" data-testid="live-frame">
      {text}
    </div>
  );
}

export async function popOutStage(): Promise<void> {
  await flushNow().catch(() => undefined);
  try {
    await popOutPart(STAGE_PART, { title: "Stage — Flipbook", width: 960, height: 600, params: { view: useUI.getState().view } });
  } catch (e) {
    toast({ tone: "danger", title: toAppError(e).message });
  }
}

function MakeStampDialog({ onClose }: { onClose(): void }) {
  const [name, setName] = useState("My stamp");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const bmp = getDesk()?.selectionBitmap();
    if (!bmp) return onClose();
    setBusy(true);
    try {
      await useStamps.getState().add(name.trim() || "My stamp", bmp);
      toast({ tone: "success", title: "Stamp saved: find it in the Stamps panel" });
      onClose();
    } catch (e) {
      toast({ tone: "danger", title: toAppError(e).message });
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Make stamp"
      onClose={onClose}
      width={360}
      actions={
        <>
          <Button tip="Close without making a stamp" onClick={onClose}>
            Cancel
          </Button>
          <Button tip="Keep the selection as a stamp for every flipbook" variant="primary" disabled={busy} reason="Saving…" onClick={() => void save()}>
            Save stamp
          </Button>
        </>
      }
    >
      <label>
        Name <input className={ui.field} aria-label="Stamp name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />
      </label>
    </Dialog>
  );
}

export interface StudioProps {
  projectId: string;
  /** Leave to the shelf. */
  onBack(): void;
  embedded?: boolean;
}

export function Studio({ projectId, onBack, embedded }: StudioProps) {
  const doc = useFlipbook((s) => s.doc);
  const layout = useFlipbook((s) => s.layout);
  const layoutChosen = useFlipbook((s) => s.layoutChosen);
  const swapped = useFlipbook((s) => s.view.swapped);
  const soundOpen = useFlipbook((s) => s.soundOpen);
  const shootOpen = useFlipbook((s) => s.shootOpen);
  const exportOpen = useFlipbook((s) => s.exportOpen);
  const missing = useFlipbook((s) => s.missingPhotos);
  const [fullFlag, setFull] = useFullscreen();
  const studio = fullFlag && !embedded;
  const bookName = useFlipbook((s) => s.name);
  const saveStatus = useFlipbook((s) => s.saveStatus);
  useWindowDocument(bookName || null, saveStatus !== "saved");
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(root);
  const compact = useMediaQuery("(max-width: 1099px)") || useMediaQuery("(max-height: 659px)");
  const popped = useWindowOpen(partWindowKey(STAGE_PART));
  const [peek, setPeek] = useState(false);
  const [stampDialog, setStampDialog] = useState(false);
  const [hintShown, setHintShown] = useState(false);

  const toggleStudio = useCallback(() => {
    if (!embedded) setFull(!fullFlag);
  }, [embedded, fullFlag, setFull]);
  const openExport = useCallback(() => {
    void flushNow()
      .catch(() => undefined)
      .finally(() => useFlipbook.getState().patch({ exportOpen: true }));
  }, []);

  useStudioKeys({ toggleStudio, openExport, setPeek }, true);
  useBeforePopOut("flipbook", flushNow);
  useEffect(() => onMissingPhotos((ids) => useFlipbook.getState().patch({ missingPhotos: ids })), []);
  useEffect(() => void useStamps.getState().load(), []);

  // The effective layout: a Stage window means Desk only; until the user chooses, the 1.3:1 rule decides.
  const chosen = layoutChosen && layout !== "popout" ? layout : autoLayout(size.width, size.height);
  const eff = popped ? "desk" : chosen;
  const shown = popped ? "popout" : chosen;

  const onLayout = useCallback(
    (l: "side" | "stacked" | "desk" | "popout") => {
      if (l === "popout") {
        if (popped) void closeWindow(partWindowKey(STAGE_PART)).catch(() => undefined);
        else void popOutStage();
        return;
      }
      if (popped) void closeWindow(partWindowKey(STAGE_PART)).catch(() => undefined);
      chooseLayout(l);
    },
    [popped],
  );

  // Studio mode is suggested once at 960 x 600 inside Toolbox.
  useEffect(() => {
    if (!compact || studio || embedded || hintShown) return;
    try {
      if (localStorage.getItem("flipbook.studioHint")) return;
      localStorage.setItem("flipbook.studioHint", "1");
    } catch {
      /* no storage */
    }
    setHintShown(true);
  }, [compact, studio, embedded, hintShown]);

  if (!doc) return null;
  const stage = eff !== "desk";
  const vertical = eff === "side";
  const header = <HeaderContent studio={studio} onToggleStudio={toggleStudio} onBack={() => void closeFlipbook().then(onBack)} onExport={openExport} onPopOutStage={() => void popOutStage()} />;
  return (
    <div
      ref={setRoot}
      className={cx(styles.root, compact && styles.compact)}
      data-design="flipbook"
      data-compact={compact ? "true" : "false"}
      data-studio={studio ? "true" : "false"}
      data-layout={eff}
      data-testid="flipbook-studio"
      data-file-drop-target
    >
      {studio ? (
        <div className={styles.strip} data-testid="studio-strip">
          <div className={styles.stripBar} role="toolbar" aria-label="Flipbook header">
            {header}
          </div>
        </div>
      ) : (
        <ToolHeader aria-label="Flipbook">{header}</ToolHeader>
      )}
      {hintShown ? (
        <div className={styles.banner} role="status">
          This window is small. Studio mode (F) gives the screens the whole window.
          <Button tip="Enter Studio mode" onClick={toggleStudio}>
            Studio mode
          </Button>
          <Button tip="Hide this hint" variant="ghost" onClick={() => setHintShown(false)}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {missing.length > 0 ? (
        <div className={styles.banner} role="alert">
          Some photos couldn&apos;t be read ({missing.length}).
          <Button tip="Take the unreadable photos off their frames" onClick={() => void removeMissingPhotos()}>
            Remove missing photos
          </Button>
        </div>
      ) : null}

      <div className={styles.work} data-layout={eff} data-swapped={swapped || undefined}>
        {stage ? (
          <section className={styles.stage} aria-label="Stage" data-testid="stage-col">
            <StagePreview />
          </section>
        ) : null}
        <Hinge vertical={vertical} layout={shown} onLayout={onLayout} compact={compact} />
        <section className={styles.desk} aria-label="Desk">
          {shootOpen ? (
            <ShootMode
              projectId={projectId}
              onCapture={(photoId) => void captureFrame(photoId)}
              onExit={() => useFlipbook.getState().patch({ shootOpen: false })}
            />
          ) : (
            <>
              <div className={styles.deskRow}>
                <ToolTray />
                <Desk onMakeStamp={() => setStampDialog(true)} />
                <InkTray compact={compact} />
              </div>
              <PanelBar compact={compact} />
            </>
          )}
        </section>
        {peek && !stage ? (
          <div className={styles.peek} aria-hidden="true">
            <StagePreview />
          </div>
        ) : null}
      </div>

      {soundOpen ? (
        <div className={cx(styles.drawer, compact && styles.drawerOverlay)} data-testid="sound-drawer">
          <SoundDrawer projectId={projectId} onClose={() => useFlipbook.getState().patch({ soundOpen: false })} />
        </div>
      ) : null}
      <Reel compact={compact} />
      <LiveFrame />
      {exportOpen ? <ExportSheet projectId={projectId} onClose={() => useFlipbook.getState().patch({ exportOpen: false })} /> : null}
      {stampDialog ? <MakeStampDialog onClose={() => setStampDialog(false)} /> : null}
    </div>
  );
}
