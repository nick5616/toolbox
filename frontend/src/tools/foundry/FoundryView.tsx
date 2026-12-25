/**
 * Foundry (Phase 26): a headless software factory for your repos.
 * This file is the layout: header, Reliquary, Conduit, Queue, Chamber, the screens (Ledger, Playbook, Settings)
 * and the dialogs. It opens and looks like every other tool.
 */
import { useEffect, useState } from "react";
import { ToolHeader, toast } from "@/components";
import { useAppWindow } from "@/desktop/window/context";
import { FoundryService } from "@/lib/api";
import { useIsEmbedded, useToolHandoff } from "@/lib/embed";
import { useElementSize } from "@/lib/useElementSize";
import { toAppError } from "@/lib/errors";
import { subscribeFoundry, useFoundry } from "@/foundry/state";
import { useFoundryView } from "@/foundry/viewState";
import { ArmSheet } from "./ui/ArmSheet";
import { Chamber } from "./ui/Chamber";
import { Conduit } from "./ui/Conduit";
import { Header } from "./ui/Header";
import { InscribeDock, InscribeModal } from "./ui/Inscribe";
import { ItemDialogs } from "./ui/ItemDialogs";
import { LedgerScreen } from "./ui/LedgerScreen";
import { PlaybookScreen } from "./ui/PlaybookScreen";
import { ProjectSheet } from "./ui/ProjectSheet";
import { ShellDock } from "./ui/ShellDock";
import { Queue } from "./ui/Queue";
import { Reliquary } from "./ui/Reliquary";
import { SettingsScreen } from "./ui/SettingsScreen";
import { Banners, DepsStrip, FirstRun, useFoundryRequires } from "./ui/States";
import { openNeedsYou, useFoundryKeys } from "./ui/useFoundryKeys";
import { useGateToasts } from "./ui/useGateToasts";
import { useQueueModel } from "./ui/useQueueModel";
import "./ui/tokens.css";
import styles from "./ui/foundry.module.css";

export { ChamberBody } from "./ui/Chamber";

/** At this width and below the chamber overlays the queue (SPEC §8.2). */
export const OVERLAY_AT = 1100;
/** Below this width the Reliquary shrinks to a rail of lamps. */
export const RAIL_BELOW = 820;
/** The inline Inscribe field needs a window this tall (SPEC §8.2). */
export const DOCK_MIN_HEIGHT = 720;
/** The same, measured on a desktop window's content (the title bar and taskbar take their share of the screen). */
export const DOCK_MIN_CONTENT_HEIGHT = 640;
const REQUEST_FILE = /\.(md|markdown|txt)$/i;

/** Whether the view is tall enough for the inline Inscribe field: the window's content in a desktop window, else the page. */
function useDockHeight(): boolean {
  const win = useAppWindow();
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    if (win) return;
    const on = () => setH(window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [win]);
  return win ? win.size.h >= DOCK_MIN_CONTENT_HEIGHT : h >= DOCK_MIN_HEIGHT;
}

/** Request files dropped on Foundry (or sent to it): the text of each .md/.txt becomes an item to inscribe. */
async function readRequests(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths.filter((x) => REQUEST_FILE.test(x))) {
    try {
      const text = (await FoundryService.ReadRequestFile(p)).trim();
      if (text) out.push(text);
    } catch (e) {
      toast({ tone: "warn", title: `Couldn't read ${p.split(/[\\/]/).pop() ?? p}`, description: toAppError(e).message, duration: 8000 });
    }
  }
  return out;
}

export default function FoundryView(_props: { moduleId?: string }) {
  const embedded = useIsEmbedded();
  const screen = useFoundry((s) => s.screen);
  const loaded = useFoundry((s) => s.loaded);
  const haveFolder = useFoundry((s) => !!s.settings?.reposFolder || s.projectOrder.length > 0);
  const selected = useFoundry((s) => !!s.items[s.selected]);
  const chamberOpen = useFoundryView((s) => s.chamberOpen);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const { width } = useElementSize(root);
  const tallEnough = useDockHeight();
  const model = useQueueModel();
  const overlay = width > 0 && width <= OVERLAY_AT;
  const rail = width > 0 && width < RAIL_BELOW && !embedded;
  const forge = screen === "forge";

  useFoundryRequires();
  useEffect(() => {
    const release = subscribeFoundry();
    void useFoundry.getState().load();
    return release;
  }, []);
  useGateToasts();
  useFoundryKeys({ model, forge, overlay });
  useToolHandoff("foundry", (h) => {
    useFoundry.getState().setScreen("forge");
    if (h.text?.body) useFoundryView.getState().openInscribe({ text: h.text.body });
    if (h.inputs.length > 0) {
      void readRequests(h.inputs).then((texts) => {
        if (texts.length > 0) useFoundryView.getState().openInscribe({ preset: texts });
        else toast({ title: "Foundry reads request files", description: "Drop .md or .txt files to turn each into an item.", duration: 5000 });
      });
    }
  });

  const showChamber = forge && selected && (!overlay || chamberOpen);
  const first = loaded && !haveFolder;
  const dock = forge && !first && tallEnough;

  return (
    <div ref={setRoot} className={styles.root} data-design="foundry" data-testid="foundry-root" data-overlay={overlay}>
      <ToolHeader aria-label="Foundry">
        <Header onNeeds={() => openNeedsYou(model)} />
      </ToolHeader>
      <div className={styles.body}>
        {forge && !first && <Reliquary compact={rail} />}
        <div className={styles.center}>
          <DepsStrip />
          <Banners />
          {first && forge ? (
            <FirstRun />
          ) : screen === "ledger" ? (
            <LedgerScreen />
          ) : screen === "playbook" ? (
            <PlaybookScreen />
          ) : screen === "settings" ? (
            <SettingsScreen />
          ) : (
            <>
              <Conduit />
              <div className={styles.split}>
                <Queue footer={dock ? <InscribeDock /> : undefined} />
                {showChamber && <Chamber overlay={overlay} />}
              </div>
              <ShellDock />
            </>
          )}
        </div>
      </div>
      <InscribeModal />
      <ArmSheet />
      <ProjectSheet />
      <ItemDialogs />
    </div>
  );
}
