/**
 * Jam: the sound on a stage with your hands on it. The stage is the living
 * body with the channels standing at its edges; under it, the transport and
 * the three trays. It opens with sound, records from the first touch, and
 * every take can be opened as a map of its moves.
 */
import { LoosePicker } from "@/blocks/loose-sounds";
import { useEffect, useRef, useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { describeGenome } from "@/blocks/looks/body";
import { useReducedMotion } from "@/blocks/cabinet/SceneCanvas";
import { Button, Icon, IconButton, SegmentedControl, toast, ToolHeader } from "@/components";
import { useFullscreen, useKeepAwake, useWindowDocument } from "@/desktop/window/hooks";
import { FilesService, JamService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { chooseFolder } from "@/lib/gather";
import { registerDropTarget } from "@/lib/dropTargets";
import { useToolHandoff } from "@/lib/embed";
import { useCommands } from "@/lib/commands";
import { useWindowKey } from "@/lib/shortcuts";
import type { ToolViewProps } from "../index";
import { Controllers } from "./controllers/Controllers";
import { setLearning, useControllers } from "./controllers/store";
import { KeyMap, useKeyMap } from "./KeyMap";
import { openInHorizon } from "./map/horizon";
import { MapView } from "./map/MapView";
import { Board } from "./board/Board";
import { mix } from "./mix/board";
import { Coming, RewindButton } from "./mix/KeepGoing";
import { Mixer } from "./mix/Mixer";
import { renderVersion } from "./map/render";
import { clock, SessionList, useSessions } from "./session/SessionList";
// The stage's controls join the registry before anything builds a sound plan.
import "./stage/controls";
import { Creature, panic } from "./stage/Creature";
import { Standing, usePlaced } from "./stage/Deep";
import { Plain } from "./stage/Plain";
import { Pods } from "./stage/Pods";
import { stage } from "./stage/shared";
import { Tray, TrayTabs, type TrayId } from "./stage/Trays";
import { useGenome } from "./stage/useGenome";
import { AUDIO_EXTS, holdBoard, jamBoard, urlFor, useJam } from "./store";
import "./ui/tokens.css";
import s from "./JamView.module.css";

const DROP = "jam-drop:";
const TRAY_KEY = "jam.tray";
const VIEW_KEY = "jam.view";
type Live = "board" | "mix" | "stage";
const LIVE: readonly Live[] = ["board", "mix", "stage"];

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["range", "checkbox", "radio"].includes((t as HTMLInputElement).type)));

/** When the take in hand began: its clock doesn't start over when the view changes. */
let takeStarted = 0;
useJam.subscribe((s, was) => {
  if (s.session && !was.session) takeStarted = Date.now();
});

/** Time since the take began, while it records. */
function Recording() {
  const session = useJam((j) => j.session);
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!session?.name) return;
    const t0 = takeStarted || Date.now();
    setSince(Date.now() - t0);
    const t = window.setInterval(() => setSince(Date.now() - t0), 500);
    return () => window.clearInterval(t);
  }, [session?.name]);
  if (!session) return null;
  return (
    <span className={s.rec}>
      <span className={s.dot} aria-hidden="true" />
      <span role="status" className={s.recWord}>
        Recording
      </span>
      <span>{clock(since)}</span>
      <Button size="sm" variant="ghost" onClick={() => void jamBoard().endSession()} data-tip="Stops and files this take">
        Finish take
      </Button>
    </span>
  );
}

/** The take that just ended, and where it can go. */
function LastTake({ onMap, inBar }: { onMap(id: string): void; inBar?: boolean }) {
  const last = useJam((j) => j.last);
  const hidden = useJam((j) => !!j.session || !!j.pass);
  const [busy, setBusy] = useState(false);
  if (!last || hidden) return null;
  const horizon = async () => {
    setBusy(true);
    try {
      await openInHorizon(last.id, null);
    } catch (e) {
      toast({ title: toAppError(e).message, tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.last} data-bar={inBar || undefined}>
      <span>
        {last.name}, {clock(last.lengthMs)}
      </span>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => void horizon()} data-tip="Opens there as a new piece, playing">
        Open in Horizon
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onMap(last.id)}>
        Open its map
      </Button>
      <IconButton icon="x" size="sm" label="Dismiss" onClick={() => useJam.setState({ last: null })} />
    </div>
  );
}

/**
 * Starts the stage playing when the window was opened by hand (browsers allow
 * sound then), or at the first touch otherwise. The board throws such a take
 * away again if nothing in it was touched.
 */
function useOpensWithSound(root: React.RefObject<HTMLDivElement | null>) {
  const ready = useJam((j) => j.ready);
  const count = useJam((j) => j.channels.length);
  const busy = useJam((j) => j.busy);
  const done = useRef(false);

  useEffect(() => {
    if (done.current || !ready || !count || busy) return;
    const begin = () => {
      if (done.current) return;
      done.current = true;
      if (useJam.getState().playing || useJam.getState().session) return;
      void jamBoard().play({ auto: true });
    };
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (activation?.hasBeenActive) return begin();
    const el = root.current;
    const first = (e: Event) => {
      // a button says what it wants itself
      if (!(e.target instanceof HTMLElement && e.target.closest("button, input, select"))) begin();
    };
    el?.addEventListener("pointerdown", first);
    return () => el?.removeEventListener("pointerdown", first);
  }, [ready, count, busy, root]);
}

export default function JamView(_: ToolViewProps) {
  // The place she is: the board until she says otherwise.
  const [mode, setMode] = useState<Live | "map">(() => LIVE.find((v) => v === window.localStorage.getItem(VIEW_KEY)) ?? "board");
  const [mapId, setMapId] = useState("");
  const [tray, setTray] = useState<TrayId | null>(() => {
    const t = window.localStorage.getItem(TRAY_KEY);
    return t === "decks" || t === "bend" || t === "deep" ? t : null;
  });
  const [full, setFull] = useState(false);
  const [plain, setPlain] = useState(false);
  const [takes, setTakes] = useState(false);
  const [controllers, setControllers] = useState(false);
  const [studio, setStudio] = useFullscreen();
  const channels = useJam((j) => j.channels);
  const playing = useJam((j) => j.playing);
  const pass = useJam((j) => j.pass);
  const busy = useJam((j) => j.busy);
  const ask = useJam((j) => j.ask);
  const listening = useJam((j) => j.listening);
  const problem = useJam((j) => j.problem);
  const ready = useJam((j) => j.ready);
  const name = useJam((j) => j.name);
  const snap = useJam((j) => j.snap);
  const session = useJam((j) => j.session);
  const sessions = useSessions();
  const still = useReducedMotion();
  const { genome, heard } = useGenome(channels);
  const root = useRef<HTMLDivElement>(null);
  const wasPass = useRef(false);
  /** Where the sound is played from: the board, the mixer or the stage, whichever she was on. */
  const live = useRef<Live>("board");
  if (mode !== "map") live.current = mode;
  useEffect(() => {
    if (mode !== "map") window.localStorage.setItem(VIEW_KEY, mode);
  }, [mode]);
  const turn = () => setMode((v) => LIVE[(LIVE.indexOf(v === "map" ? live.current : v) + 1) % LIVE.length]!);

  useEffect(() => {
    const release = holdBoard();
    // a handle for checks in development builds and the browser harness
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __jam: { board: jamBoard(), store: useJam, service: JamService, renderVersion, urlFor, stage } });
    return release;
  }, []);

  useOpensWithSound(root);

  const openTray = (id: TrayId | null) => {
    setTray(id);
    if (!id) setFull(false);
    window.localStorage.setItem(TRAY_KEY, id ?? "");
  };

  // An effect's picture wants the room; its shelf folds away.
  const opened = usePlaced((p) => p.open);
  useEffect(() => {
    if (!opened) return;
    setTray((t) => (t === "deep" ? null : t));
    setFull(false);
  }, [opened]);

  // A pass over the map ends back on the map.
  useEffect(() => {
    if (pass) {
      wasPass.current = true;
      setMode(live.current);
    } else if (wasPass.current) {
      wasPass.current = false;
      setMode("map");
    }
  }, [pass]);

  const addFiles = (paths: string[]) => {
    setMode(live.current);
    void jamBoard().addFiles(paths);
  };
  const addRef = useRef(addFiles);
  addRef.current = addFiles;
  useEffect(
    () =>
      registerDropTarget(DROP, (rest, paths) => {
        // onto "Next": they wait there; anywhere else they go straight on stage
        if (rest === "queue") void mix.queueSongs(paths);
        else addRef.current(paths);
      }),
    [],
  );
  useToolHandoff("jam", (h) => {
    if (h.inputs.length) addRef.current(h.inputs);
  });

  useKeepAwake(session || pass ? "Jam is recording" : null);
  useWindowDocument(name === "Jam" ? null : name);

  const openMap = (id: string) => {
    setMapId(id);
    setMode("map");
    setTakes(false);
  };
  const shownMap = mapId && sessions.some((x) => x.id === mapId) ? mapId : (sessions[0]?.id ?? "");

  // What the app's "?" list and Start show for this window. The keys are bound below.
  useCommands([
    { id: "jam.play", title: "Play, stop", section: "Jam", icon: "play", shortcut: "Space", run: () => jamBoard().toggleTransport() },
    { id: "jam.panic", title: "Panic: everything to rest on the beat", section: "Jam", icon: "square", shortcut: "Escape", run: panic },
    { id: "jam.map", title: "Performance map, and back", section: "Jam", shortcut: "M", run: () => setMode((v) => (v === "map" ? live.current : "map")) },
    { id: "jam.mixer", title: "Board, mixer, stage", section: "Jam", shortcut: "X", run: turn },
    { id: "jam.rewind", title: "Rewind: pull it back and start the part again", section: "Jam", icon: "rotate-ccw", shortcut: "H", run: () => jamBoard().rewind() },
    { id: "jam.keep", title: "Keep it going, on or off", section: "Jam", icon: "infinity", run: () => jamBoard().keepGoing(!useJam.getState().going.on) },
    { id: "jam.plain", title: "Plain controls", section: "Jam", shortcut: "B", run: () => setPlain((v) => !v) },
    { id: "jam.keys", title: "Every key Jam answers to", section: "Jam", run: () => useKeyMap.setState({ open: true }) },
  ]);

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const key = e.key.toLowerCase();
    if (key === "escape" && useKeyMap.getState().open) {
      e.preventDefault();
      useKeyMap.setState({ open: false });
    } else if (key === "m") {
      e.preventDefault();
      setMode((v) => (v === "map" ? live.current : "map"));
    } else if (key === "x") {
      e.preventDefault();
      turn();
    } else if (mode !== "map") {
      if (key === " " && !(e.target instanceof HTMLElement && e.target.closest("button, a, [role=menuitem]"))) {
        e.preventDefault();
        jamBoard().toggleTransport();
      } else if (key === "h") {
        e.preventDefault();
        jamBoard().rewind();
      } else if (key === "b") {
        e.preventDefault();
        setPlain((v) => !v);
      } else if (key === "escape") {
        if (useControllers.getState().learning) setLearning(false);
        else if (controllers) setControllers(false);
        else if (takes) setTakes(false);
        else if (playing || session) panic();
        else if (studio) setStudio(false);
        else return;
        e.preventDefault();
      }
    }
  });

  const choose = async () => {
    try {
      const paths = (await FilesService.PickWith("Choose stems", AUDIO_EXTS.map((x) => `.${x}`), true)) ?? [];
      if (paths.length) addFiles(paths);
    } catch {
      // closing the chooser is not a mistake
    }
  };

  const add = (
    <>
      <Button size="sm" variant="ghost" icon="plus" onClick={() => void choose()} data-tip="Drop files anywhere works as well">
        Add sounds
      </Button>
      <Button size="sm" variant="ghost" icon="folder-open" onClick={() => void chooseFolder("Add a folder of songs or stems").then((d) => d && addFiles([d]))} data-tip="Every song in it: a few start, the rest wait under Next">
        Add folder
      </Button>
      <FromLibraryButton onPick={addFiles} exts={AUDIO_EXTS} multiple />
      <LoosePicker onUse={(path) => addFiles([path])} />
    </>
  );

  return (
    <div ref={root} className={s.root} data-design="jam" data-mode={mode} id={`${DROP}window`} data-file-drop-target="">
      <ToolHeader aria-label="Jam">
        <SegmentedControl
          aria-label="Board, mixer, stage or performance map"
          value={mode}
          onChange={(v) => setMode(v)}
          options={[
            { value: "board", label: "Board" },
            { value: "mix", label: "Mixer" },
            { value: "stage", label: "Stage" },
            { value: "map", label: "Map" },
          ]}
        />
        <Button size="sm" variant="ghost" icon="file-plus" onClick={() => void jamBoard().newProject()} data-tip="An empty stage. Your takes stay">
          New
        </Button>
        <Button size="sm" variant="ghost" aria-expanded={controllers} onClick={() => setControllers(!controllers)} data-tip="MIDI controllers and Learn">
          Controllers
        </Button>
      </ToolHeader>

      {mode === "map" ? (
        <>
          <SessionList sessions={sessions} selected={shownMap} onOpen={openMap} />
          <main className={s.map}>
            {shownMap ? (
              <MapView key={shownMap} sessionId={shownMap} />
            ) : (
              <div className={s.empty}>
                <p>No takes yet. Touch anything on the stage and it is recorded.</p>
                <Button size="sm" variant="secondary" onClick={() => setMode(live.current)}>
                  To the stage
                </Button>
              </div>
            )}
          </main>
        </>
      ) : mode === "board" ? (
        <main className={s.stage}>
          <Board dropId={`${DROP}queue`} add={add} record={<><Recording /><LastTake onMap={openMap} inBar /></>} />
        </main>
      ) : mode === "mix" ? (
        <main className={s.stage}>
          <Mixer dropId={`${DROP}queue`} record={<><Recording /><LastTake onMap={openMap} inBar /></>} />
        </main>
      ) : (
        <main className={s.stage} data-full={full && tray ? true : undefined}>
          <div className={s.room}>
            <Creature genome={genome} still={still} />
            <Pods genome={genome} heard={heard} />
            <Standing />
            {plain && <Plain genome={genome} />}
            <Controllers open={controllers} onClose={() => setControllers(false)} />
            <div className={s.corner}>
              <Button size="sm" variant="ghost" icon="history" aria-expanded={takes} onClick={() => setTakes(!takes)} data-tip="Every take, with its length and drawing">
                Takes{sessions.length ? ` ${sessions.length}` : ""}
              </Button>
              {(busy || listening) && (
                <span className={s.busy} role="status">
                  {busy || "Finding the beat"}…
                </span>
              )}
            </div>
            <div className={s.add}>
              {add}
              <IconButton icon="sliders-horizontal" size="sm" label="Plain controls (B)" aria-pressed={plain} onClick={() => setPlain(!plain)} />
              <IconButton
                icon={studio ? "minimize-2" : "maximize-2"}
                size="sm"
                label={studio ? "Leave studio mode" : "Studio mode: the whole screen"}
                aria-pressed={studio}
                onClick={() => {
                  if (!studio) openTray(null);
                  setStudio(!studio);
                }}
              />
            </div>
            {genome && !plain && <p className={s.species}>{describeGenome(genome)}</p>}
            {!channels.length && ready && (
              <div className={s.arriving}>
                <p>{busy ? "Something is assembling." : "Drop a song's stems here. Drop another to mix it in."}</p>
                {!busy && <div>{add}</div>}
              </div>
            )}
            {ask && (
              <div className={s.ask} role="alertdialog" aria-label="Replace a song">
                <span>
                  Side {ask.side.toUpperCase()} has “{ask.old}”. Put “{ask.title}” there instead?
                </span>
                <Button size="sm" variant="primary" autoFocus onClick={() => void jamBoard().replaceSide(true)}>
                  Replace
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void jamBoard().replaceSide(false)}>
                  Keep
                </Button>
              </div>
            )}
            {channels.length > 0 && !playing && !busy && !session && ready && (
              <button type="button" className={s.wake} onClick={() => void jamBoard().play()}>
                <Icon name="play" size={14} /> Wake it
              </button>
            )}
            <LastTake onMap={openMap} />
            {takes && (
              <div className={s.drawer}>
                <SessionList sessions={sessions} onOpen={openMap} />
              </div>
            )}
          </div>

          <div className={s.bar}>
            <Button variant="primary" size="sm" icon={playing ? "square" : "play"} onClick={() => jamBoard().toggleTransport()} data-tip="Space">
              {pass ? "Finish the pass" : playing ? "Stop" : "Play"}
            </Button>
            <RewindButton />
            <SegmentedControl
              aria-label="Snap jumps, loops and mutes"
              value={snap}
              onChange={(v) => jamBoard().setSnap(v as "off" | "beat" | "bar")}
              options={[
                { value: "off", label: "Off" },
                { value: "beat", label: "Beat" },
                { value: "bar", label: "Bar" },
              ]}
            />
            <Button size="sm" variant="secondary" onClick={panic} data-tip="Everything back to rest on the next beat (Esc)">
              Panic
            </Button>
            <Recording />
            <Coming />
            {pass && <span className={s.pass}>Playing over “{pass.version.name}”. Only what you touch is replaced.</span>}
            <span className={s.spacer} />
            <TrayTabs open={tray} onOpen={openTray} />
          </div>
          <Tray open={tray} full={full} onFull={setFull} onFold={() => openTray(null)} />
        </main>
      )}
      <KeyMap />
      {problem && (
        <div className={s.problem} role="alert">
          <Icon name="triangle-alert" size={14} />
          <span>{problem}</span>
          <Button size="sm" variant="ghost" onClick={() => useJam.setState({ problem: "" })}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
