/**
 * Overprint: each song is an ink, and a remix is one printed over another. Four
 * rooms of one print shop: the songs, putting them in register, the press bed
 * where a print is made by hand, and the wall it hangs on.
 */
import { isLoose } from "@/blocks/loose-sounds";
import { Fragment, useEffect, useRef, useState } from "react";
import { OverprintAsk } from "@/blocks/ask/OverprintAsk";
import { Button, Icon, MenuButton, toast, ToolHeader } from "@/components";
import { useAppWindow } from "@/desktop/window/context";
import { useKeepAwake, useWindowDocument } from "@/desktop/window/hooks";
import { LastExport } from "@/editor/export/LastExport";
import { FilesService } from "@/lib/api";
import { useSheetCovers } from "./ui/usePressPrint";
import { chooseFolder, gather } from "@/lib/gather";
import { registerDropTarget } from "@/lib/dropTargets";
import { useToolHandoff } from "@/lib/embed";
import { useWindowKey } from "@/lib/shortcuts";
import { useJobs } from "@/state/jobs";
import { DepsGate } from "../_kit";
import type { ToolViewProps } from "../index";
import { hush } from "./hear";
import { AUDIO_EXTS, chooseSound, isAudioPath } from "./files";
import { baseName } from "./model";
import { openPrint, Session, useOverprint, type Room } from "./session";
import { normalize } from "./model";
import { ClipSheet } from "./ui/ClipSheet";
import { ExportSheet } from "./ui/ExportSheet";
import { PressRoom } from "./ui/PressRoom";
import { MatchRoom } from "./ui/MatchRoom";
import { RegisterRoom } from "./ui/RegisterRoom";
import { SongsRoom } from "./ui/SongsRoom";
import { Wall } from "./wall/Wall";
import "./ui/tokens.css";
import s from "./ui/Overprint.module.css";

const DROP = "overprint-drop:";
/** Rooms on the main path; Export follows them. */
const MAIN = 3;

const ROOMS: { id: Room; label: string }[] = [
  { id: "songs", label: "Songs" },
  { id: "wall", label: "Wall" },
  { id: "press", label: "Press" },
  // side rooms, set smaller after the path
  { id: "register", label: "Line up" },
  { id: "match", label: "Match" },
];

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["range", "checkbox"].includes((t as HTMLInputElement).type)));

export default function OverprintView(_: ToolViewProps) {
  const [asking, setAsking] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [exporting, setExporting] = useState(false);
  const [clipping, setClipping] = useState(false);
  const held = useRef<Session | null>(null);
  const state = useOverprint();
  const doc = state.history.present;
  const print = openPrint(doc);

  useEffect(() => {
    const next = new Session();
    held.current = next;
    setSession(next);
    void next.start();
    // a handle for checks in development builds and the browser harness
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __overprint: { session: next, store: useOverprint } });
    return () => {
      held.current = null;
      void next.dispose();
    };
  }, []);

  const take = async (given: string[], loose: boolean) => {
    const { paths, songs } = await gather(given, AUDIO_EXTS);
    const sounds = paths.filter(isAudioPath);
    if (!sounds.length) {
      if (paths.length) toast({ title: "Overprint takes sound files (or video with sound)", tone: "warn" });
      return;
    }
    if (songs > 1 && !loose) toast({ title: `${songs} songs on the bench`, description: "Each is heard once. The first prints come while the rest are still being heard", tone: "success" });
    if (loose || sounds.every(isLoose)) void held.current?.addSounds(sounds);
    else void held.current?.addSongs(sounds);
    // a loose sound dragged onto the press stays on the press
    if (!sounds.every(isLoose)) useOverprint.setState({ room: "songs" });
  };
  const takeRef = useRef(take);
  takeRef.current = take;
  useEffect(() => registerDropTarget(DROP, (rest, paths) => void takeRef.current(paths, rest === "sounds")), []);
  useToolHandoff("overprint", (h) => {
    if (h.inputs.length) void takeRef.current(h.inputs, false);
  });

  const busy = state.wordJobs.length > 0 || state.listening.length > 0 || state.splitting.length > 0 || state.exporting.length > 0 || state.warping.length > 0;
  useKeepAwake(state.exporting.length ? "Overprint is printing" : null);
  useWindowDocument(state.name || null);

  const room = state.room;
  useSheetCovers(doc);
  // files move while nobody is looking: look again on a new room or coming back
  const focused = useAppWindow()?.focused ?? true;
  useEffect(() => {
    if (focused && session && useOverprint.getState().ready) void session.refresh();
  }, [session, room, focused]);

  // an audition belongs to the room it was started in
  useEffect(() => () => hush(), [room]);

  // the register room owns the sound while you are in it
  const group = state.group || doc.groups[0]?.id || "";
  useEffect(() => {
    if (!session || room !== "register" || !group) return;
    void session.registerOn(group);
    return () => session.registerOff();
  }, [session, room, group, state.studies]);

  useWindowKey("keydown", (e) => {
    if (!session || e.defaultPrevented || typing(e.target)) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === "z" || key === "y") {
        e.preventDefault();
        session.undo(!(key === "y" || e.shiftKey));
      }
      return;
    }
    if (e.altKey) return;
    if (key === " " && (room === "press" || room === "register") && !(e.target instanceof HTMLElement && e.target.closest("button, a, [role=menuitem], input"))) {
      e.preventDefault();
      session.toggle();
    } else if (key === "b" && room === "press") {
      e.preventDefault();
      useOverprint.setState({ blueprint: !state.blueprint });
    }
  });

  const choose = async (loose = false) => {
    try {
      const paths = (await FilesService.PickWith(loose ? "Add loose sounds" : "Add songs or stems", AUDIO_EXTS.map((x) => `.${x}`), true)) ?? [];
      await take(paths, loose);
    } catch {
      // closing the chooser is not a mistake
    }
  };
  const chooseWhole = async () => {
    const dir = await chooseFolder("Add a folder of songs or stems");
    if (dir) await take([dir], false);
  };

  const relink = async (from: string) => {
    const to = await chooseSound(`Find ${baseName(from)}`);
    if (to) void session?.relink(from, to);
  };

  const jobs = useJobs((j) => j.byId);
  const working = state.splitting.length ? "Splitting into stems" : state.listening.length ? "Listening to the songs" : state.exporting.length ? "Printing the export" : state.warping.length ? "Fitting the songs together" : state.wallBusy === "wall" ? "Printing nine" : state.wordJobs.length ? "Reading the words" : "";
  const front = [...state.splitting.map((x) => x.job), ...state.listening, ...state.exporting, ...state.warping];
  const progress = (front.length ? front : state.wordJobs).map((id) => jobs[id]?.progress ?? 0);
  const percent = progress.length ? Math.round((100 * progress.reduce((a, b) => a + b, 0)) / progress.length) : 0;

  return (
    <div className={s.root} data-design="overprint" id={`${DROP}window`} data-file-drop-target="">
      <ToolHeader aria-label="Overprint">
        <MenuButton
          label={state.name || "New sheet"}
          items={() => [
            { id: "new", label: "New sheet", icon: "plus", onSelect: () => void session?.fresh() },
            ...(state.projectId
              ? [
                  { id: "dup", label: "Duplicate this sheet", icon: "copy", onSelect: () => void session?.duplicate() },
                  { id: "del", label: "Delete this sheet", icon: "trash-2", onSelect: () => void session?.remove(state.projectId) },
                ]
              : []),
            ...state.projects.filter((p) => p.id !== state.projectId).map((p) => ({ id: p.id, label: p.missing ? `${p.name} (files missing)` : p.name, icon: "history", onSelect: () => void session?.open(p.id) })),
          ]}
        />
        <Button size="sm" variant="ghost" icon="undo-2" aria-label="Undo" data-tip="Undo (Ctrl+Z)" disabled={!state.history.past.length} onClick={() => session?.undo()} />
        <Button size="sm" variant="ghost" icon="redo-2" aria-label="Redo" data-tip="Redo (Ctrl+Shift+Z)" disabled={!state.history.future.length} onClick={() => session?.undo(false)} />
        {print && <Button size="sm" variant="ghost" icon="message-square" aria-label="Ask" aria-pressed={asking} data-tip="Ask the local model for another print (optional)" onClick={() => setAsking((a) => !a)} />}
      </ToolHeader>

      <DepsGate moduleId="overprint" />

      <div className={s.tabs} role="tablist" aria-label="Rooms">
        {ROOMS.map((r, i) => (
          <Fragment key={r.id}>
          {i > 0 && i < MAIN && <span className={s.arrow} aria-hidden>→</span>}
          {i === MAIN && (
            <>
              <span className={s.arrow} aria-hidden>→</span>
              <button type="button" className={`${s.tab} ${s.exportTab}`} disabled={!print} onClick={() => setExporting(true)}>
                <Icon name="download" size={13} />
                Export
              </button>
              <button type="button" className={`${s.tab} ${s.exportTab}`} disabled={!print} data-tip="A short video of this print, with its sound" onClick={() => setClipping(true)}>
                <Icon name="film" size={13} />
                Clip
              </button>
              <span className={s.gap} aria-hidden />
            </>
          )}
          <button
            type="button"
            role="tab"
            data-room={r.id}
            className={i < MAIN ? s.tab : `${s.tab} ${s.quietTab}`}
            aria-selected={room === r.id}
            tabIndex={room === r.id ? 0 : -1}
            onClick={() => useOverprint.setState({ room: r.id })}
            onKeyDown={(e) => {
              const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = ROOMS[(i + d + ROOMS.length) % ROOMS.length]!;
              useOverprint.setState({ room: next.id });
              e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-room="${next.id}"]`)?.focus();
            }}
          >
            {r.label}
          </button>
          </Fragment>
        ))}
        <div className={s.tabsSide}>
          {(busy || state.wallBusy === "wall") && working && (
            <span className={s.working} role="status">
              <span className={s.dot} aria-hidden />
              {working}
              {percent > 0 ? ` ${percent}%` : ""}
            </span>
          )}
        </div>
      </div>

      {state.missing.length > 0 && (
        <div className={s.banner} role="alert">
          <Icon name="triangle-alert" size={14} />
          <span>
            {baseName(state.missing[0]!)} has moved or been deleted{state.missing.length > 1 ? ` (and ${state.missing.length - 1} more)` : ""}.
          </span>
          <button type="button" className={s.key} onClick={() => void relink(state.missing[0]!)}>
            Relink…
          </button>
        </div>
      )}
      {state.problem && (
        <div className={s.banner} role="alert">
          <Icon name="triangle-alert" size={14} />
          <span>{state.problem}</span>
          <button type="button" className={s.key} onClick={() => useOverprint.setState({ problem: "" })}>
            Dismiss
          </button>
        </div>
      )}

      <div className={s.room} role="tabpanel" aria-label={ROOMS.find((r) => r.id === room)?.label}>
        {session && room === "songs" && <SongsRoom session={session} onChoose={(loose) => void choose(loose)} onFolder={() => void chooseWhole()} onFiles={(p, loose) => void take(p, loose)} dropId={`${DROP}sounds`} />}
        {session && room === "register" && <RegisterRoom session={session} />}
        {session && room === "press" && <PressRoom session={session} />}
        {session && room === "wall" && <Wall session={session} />}
        {session && room === "match" && <MatchRoom session={session} onChoose={() => void choose()} />}
      </div>

      {state.result && (
        <div className={s.results}>
          <LastExport path={state.result.path} outputId={state.result.outputId} moduleId="overprint" label={state.result.label} onDismiss={() => session?.dismissResult()} />
        </div>
      )}

      {asking && session && print && (
        <OverprintAsk
          doc={state.history.present}
          printId={print.id}
          onClose={() => setAsking(false)}
          onTake={(p) => session.commit({ ...session.doc, prints: [...session.doc.prints, normalize({ ...session.doc, prints: [p] }).prints[0]!], openId: p.id, askUsed: true })}
        />
      )}
      {exporting && session && print && (
        <ExportSheet
          session={session}
          onClose={() => setExporting(false)}
          onClip={() => {
            setExporting(false);
            setClipping(true);
          }}
        />
      )}
      {clipping && session && print && <ClipSheet session={session} onClose={() => setClipping(false)} />}
    </div>
  );
}
