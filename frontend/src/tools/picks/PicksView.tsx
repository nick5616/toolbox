/**
 * Picks (Phase 23 SPEC §1.3): go through a shoot by setup, pick, compare,
 * narrow to exactly N, add edit notes, and send the list to the photographer.
 * A workspace tool: the loupe / compare / narrow / grid stage in the middle,
 * the counter and keys in a one-line bar with the burst's filmstrip above it,
 * and a rail of click-ins (Sets, Picks, Notes, Export) on the left. Under
 * 1080 px the rail folds into a Panels menu in the header.
 */
import { useEffect, useMemo } from "react";
import { useWindowDocument } from "@/desktop/window/hooks";
import { useWindowKey } from "@/lib/shortcuts";
import { Button, ClickInHost, IconButton, MenuButton, useClickIn } from "@/components";
import { useCommands } from "@/lib/commands";
import { useCompositionInputs } from "@/state/composition";
import { useToolHandoff } from "@/lib/embed";
import { useMediaQuery } from "@/lib/media";
import { openLibrary } from "@/lib/openLibrary";
import { useBeforePopOut } from "@/lib/popout";
import type { ToolViewProps } from "@/lib/toolActions";
import { pickFromLibrary } from "@/blocks/library-picker";
import { Spacer, StudioLayout, WorkspacePanel, WorkspacePreviewFrame, WorkspaceRail, panelDrawerId } from "@/workspace";
import { ANALYSIS_POLL_MAX, ANALYSIS_POLL_MS, IMAGE_EXTS, closeToSessions, flushSave, openSession, pickPictures, regroup, reloadAnalysis, startAutosave } from "./actions";
import { Bottom } from "./Bar";
import { MODULE_ID, counter, pickedIndexes } from "./logic";
import { sortByOrder } from "./order";
import { liveRank } from "./rank";
import { pathsOf } from "./Upscale";
import { usePicks } from "./store";
import { ShootPanel } from "./ShootPanel";
import { StageSwitch } from "./StageSwitch";
import { VersionsDialog, openVersionsOfOpen } from "./VersionsDialog";
import { StoryBar } from "./Story";
import { Start, addDraftPictures } from "./Start";
import { picksWorkspace as ws } from "./workspace";
import styles from "./Picks.module.css";

const PANELS = ["sets", "picks", "ranking", "notes", "export"] as const;
export const RAIL_QUERY = "(max-width: 1079px)";

/** Keys of the loupe, compare and narrow screens (the store holds the map). */
function useKeys(): void {
  useWindowKey("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (e.altKey || e.metaKey) return;
    if (usePicks.getState().handleKey(e.key, { ctrl: e.ctrlKey, shift: e.shiftKey })) e.preventDefault();
  });
}

/** Follows the grouping: while the document says it isn't analysed, ask for the groups every few seconds. */
function useAnalysisFollow(): void {
  const id = usePicks((s) => s.id);
  const waiting = usePicks((s) => (s.doc ? s.doc.analyzed === 0 : false));
  useEffect(() => {
    if (!id || !waiting) return;
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      void reloadAnalysis().then((done) => {
        if (done || tries >= ANALYSIS_POLL_MAX) clearInterval(t);
      });
    }, ANALYSIS_POLL_MS);
    return () => clearInterval(t);
  }, [id, waiting]);
}

function PanelsMenu({ summaries }: { summaries: Record<string, string> }) {
  const { open } = useClickIn();
  return (
    <>
      <MenuButton
        label="Panels"
        icon="panel-left"
        variant="ghost"
        data-tip="Sets, Picks, Ranking, Notes and Export"
        items={() => PANELS.map((id) => ({ id, label: ws.getPanel(id)?.title ?? id, icon: ws.getPanel(id)?.icon, tip: summaries[id], onSelect: () => open(panelDrawerId(id)) }))}
      />
      {/* The drawers stay mounted; the menu opens them. */}
      <span hidden>
        {PANELS.map((id) => (
          <WorkspacePanel key={id} ws={ws} panel={id} variant="icon" showSummary={false} />
        ))}
      </span>
    </>
  );
}

/**
 * Reports what the Upscaler would get (the picks in your order) for the "Uses"
 * chips, and adds the palette command "Upscale picks…". Rendered inside the
 * ClickInHost so the command can open the Export panel (whose Upscale section
 * is the launcher): the simplest route, since a stacked drawer can only be
 * opened from inside the drawer that holds it.
 */
function UpscaleHooks() {
  const doc = usePicks((s) => s.doc);
  const { open } = useClickIn();
  const paths = useMemo(() => (doc ? pathsOf(doc, sortByOrder(doc, pickedIndexes(doc))) : []), [doc]);
  useCompositionInputs(MODULE_ID, { upscaler: paths });
  useCommands(
    [
      {
        id: "picks.upscale",
        title: "Upscale picks…",
        section: "Actions",
        icon: "zoom-in",
        keywords: ["enlarge", "resolution", "bigger"],
        enabled: () => usePicks.getState().doc !== null,
        run: () => open(panelDrawerId("export")),
      },
    ],
    [open],
  );
  return null;
}

function SendButton() {
  const { open } = useClickIn();
  const n = usePicks((s) => (s.doc ? counter(s.doc).picked : 0));
  return (
    <Button variant="primary" size="sm" icon="send" data-testid="picks-send" aria-disabled={n === 0 || undefined} data-tip={n === 0 ? "Pick some pictures first" : "Send the list, a picks sheet and the pictures to the photographer"} onClick={() => n > 0 && open(panelDrawerId("export"))}>
      Send to the photographer
    </Button>
  );
}

function SaveState() {
  const dirty = usePicks((s) => s.dirty);
  return (
    <span className={styles.saveState} role="status">
      {dirty ? "Saving…" : "Saved"}
    </span>
  );
}

export default function PicksView({ moduleId }: ToolViewProps) {
  ws.useHost();
  useKeys();
  useAnalysisFollow();
  const narrow = useMediaQuery(RAIL_QUERY);
  const open = usePicks((s) => s.doc !== null);
  const rounds = usePicks((s) => s.doc !== null && s.mode === "rounds");
  const name = usePicks((s) => s.doc?.name ?? "");
  const grouped = usePicks((s) => (s.doc ? s.doc.analyzed > 0 : true));
  const setups = usePicks((s) => s.doc?.setups.length ?? 0);
  const note = usePicks((s) => s.doc?.note ?? "");
  const label = usePicks((s) => (s.doc ? counter(s.doc).label : ""));
  const shootOpen = usePicks((s) => s.shootOpen);
  const rankSummary = usePicks((s) => {
    const r = liveRank(s.doc?.rank);
    if (!r) return "Not ranked yet";
    const inSetups = r.inGroup.reduce((t, g) => t + g.length, 0);
    if (r.groups.length <= 1) return `${inSetups} of ${r.order.length} ranked`;
    return r.ranked.length > 0 ? `${r.ranked.length} ranked across setups` : `${inSetups} of ${r.order.length} ranked in their setups`;
  });

  const dirty = usePicks((s) => s.dirty);
  useWindowDocument(open ? name || "Picks" : null, !!dirty);
  useEffect(() => startAutosave(), []);
  useBeforePopOut(moduleId, flushSave);
  useToolHandoff(moduleId, (h) => {
    // A saved session (Handoff.project): open it like a pick from the sessions list.
    if (h.project?.id) {
      const pid = h.project.id;
      void (async () => {
        if (usePicks.getState().id === pid) return;
        await openSession(pid);
      })();
      return;
    }
    void (async () => {
      if (usePicks.getState().doc) await closeToSessions();
      addDraftPictures(h.inputs);
    })();
  });

  useCommands(
    [
      { id: "tool.addFiles", title: "Add pictures…", section: "Actions", shortcut: "Mod+O", icon: "plus", run: () => void pickPictures().then(addDraftPictures) },
      {
        id: "picks.addFromLibrary",
        title: "Add pictures from Library…",
        section: "Actions",
        icon: "folder-open",
        run: () => void pickFromLibrary({ exts: IMAGE_EXTS, multiple: true }).then(addDraftPictures),
      },
    ],
    [],
  );

  const summaries = { sets: setups > 0 ? `${setups} setups` : "Not grouped yet", picks: label, ranking: rankSummary, notes: note ? "Has a note" : "No note yet", export: "Send to the photographer" };

  const header = (
    <>
      <span className={styles.headTitle} data-tip={name || "Picks"}>
        {open ? name : "Picks"}
      </span>
      {open && <SaveState />}
      <Spacer />
      {open && <IconButton icon="panel-right" label={shootOpen ? "Hide the whole shoot" : "Show the whole shoot beside the picture"} kbd="S" size="sm" pressed={shootOpen} onClick={() => usePicks.getState().toggleShoot()} />}
      {open && narrow && <PanelsMenu summaries={summaries} />}
      {open && (
        <MenuButton
          label="More"
          icon="ellipsis"
          variant="ghost"
          data-tip="Other sessions, regroup, or show the exports in the Library"
          items={() => [
            { id: "sessions", label: "All sessions…", icon: "images", onSelect: () => void closeToSessions() },
            { id: "versions", label: "Versions…", icon: "history", onSelect: () => openVersionsOfOpen() },
            { id: "regroup", label: "Group the pictures again", icon: "refresh-cw", onSelect: () => void regroup() },
            { id: "lib", label: "Show Picks' files in Library", icon: "folder-open", onSelect: () => openLibrary({ moduleId: MODULE_ID }) },
          ]}
        />
      )}
      {open && <SendButton />}
      {!open && <IconButton icon="folder-open" label="Show Picks' files in Library" size="sm" onClick={() => openLibrary({ moduleId: MODULE_ID })} />}
    </>
  );

  if (rounds) {
    // Rounds is a wall with its own strip: no header, rail or bottom bar (SPEC Phase 27 §0, §4).
    return (
      <ClickInHost className={styles.view}>
        <UpscaleHooks />
        <VersionsDialog />
        <StageSwitch />
        {/* The Report's "Export picks…" opens the Export drawer. */}
        <span hidden>
          <WorkspacePanel ws={ws} panel="export" variant="icon" showSummary={false} />
        </span>
      </ClickInHost>
    );
  }

  return (
    <ClickInHost className={styles.view}>
      <UpscaleHooks />
      <VersionsDialog />
      <StudioLayout
        header={header}
        rail={open && !narrow ? <WorkspaceRail ws={ws} panels={PANELS} summaries={summaries} /> : undefined}
        stage={
          open ? (
            <div className={styles.stage}>
              {!grouped && <div className={styles.grouping}>Grouping…</div>}
              <StoryBar />
              <div className={styles.stageRow}>
                <WorkspacePreviewFrame ws={ws}>
                  <StageSwitch />
                </WorkspacePreviewFrame>
                {shootOpen && <ShootPanel />}
              </div>
            </div>
          ) : (
            <Start />
          )
        }
        bottom={open ? <Bottom /> : undefined}
      />
    </ClickInHost>
  );
}
