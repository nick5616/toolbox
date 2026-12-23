/**
 * Jam: the sound on a stage with your hands on it. It records from the first
 * touch, and every take can be opened as a map of its moves.
 *
 * This window is a thin shell: the stage, decks and bends (wave C) replace
 * what is under "Stage"; the session list, the map and the board stay.
 */
import { useEffect, useRef, useState } from "react";
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, Icon, IconButton, SegmentedControl, ToolHeader } from "@/components";
import { useKeepAwake, useWindowDocument } from "@/desktop/window/hooks";
import { FilesService, JamService } from "@/lib/api";
import { registerDropTarget } from "@/lib/dropTargets";
import { useToolHandoff } from "@/lib/embed";
import { useWindowKey } from "@/lib/shortcuts";
import type { ToolViewProps } from "../index";
import { MapView } from "./map/MapView";
import { renderVersion } from "./map/render";
import { Body } from "./session/Body";
import { clock, SessionList, useSessions } from "./session/SessionList";
import { Strips } from "./session/Strips";
import { AUDIO_EXTS, holdBoard, jamBoard, urlFor, useJam } from "./store";
import "./ui/tokens.css";
import s from "./JamView.module.css";

const DROP = "jam-drop:";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["range", "checkbox", "radio"].includes((t as HTMLInputElement).type)));

/** Time since the take began, while it records. */
function Recording() {
  const session = useJam((j) => j.session);
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!session?.name) return;
    const t0 = Date.now();
    setSince(0);
    const t = window.setInterval(() => setSince(Date.now() - t0), 500);
    return () => window.clearInterval(t);
  }, [session?.name]);
  if (!session) return null;
  return (
    <span className={s.rec}>
      <span className={s.dot} aria-hidden="true" />
      <span role="status">Recording</span>
      <span>{clock(since)}</span>
      <Button size="sm" variant="secondary" onClick={() => void jamBoard().endSession()} data-tip="Stops and files this take">
        Finish take
      </Button>
    </span>
  );
}

export default function JamView(_: ToolViewProps) {
  const [mode, setMode] = useState<"stage" | "map">("stage");
  const [mapId, setMapId] = useState("");
  const channels = useJam((j) => j.channels);
  const playing = useJam((j) => j.playing);
  const pass = useJam((j) => j.pass);
  const busy = useJam((j) => j.busy);
  const problem = useJam((j) => j.problem);
  const ready = useJam((j) => j.ready);
  const name = useJam((j) => j.name);
  const last = useJam((j) => j.last);
  const snap = useJam((j) => j.snap);
  const session = useJam((j) => j.session);
  const sessions = useSessions();
  const wasPass = useRef(false);

  useEffect(() => {
    const release = holdBoard();
    // a handle for checks in development builds and the browser harness
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __jam: { board: jamBoard(), store: useJam, service: JamService, renderVersion, urlFor } });
    return release;
  }, []);

  // A pass over the map ends back on the map.
  useEffect(() => {
    if (pass) {
      wasPass.current = true;
      setMode("stage");
    } else if (wasPass.current) {
      wasPass.current = false;
      setMode("map");
    }
  }, [pass]);

  const addFiles = (paths: string[]) => {
    setMode("stage");
    void jamBoard().addFiles(paths);
  };
  const addRef = useRef(addFiles);
  addRef.current = addFiles;
  useEffect(() => registerDropTarget(DROP, (_rest, paths) => addRef.current(paths)), []);
  useToolHandoff("jam", (h) => {
    if (h.inputs.length) addRef.current(h.inputs);
  });

  useKeepAwake(session || pass ? "Jam is recording" : null);
  useWindowDocument(name === "Jam" ? null : name);

  const openMap = (id: string) => {
    setMapId(id);
    setMode("map");
  };
  const shownMap = mapId && sessions.some((x) => x.id === mapId) ? mapId : (sessions[0]?.id ?? "");

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const key = e.key.toLowerCase();
    if (key === "m") {
      e.preventDefault();
      setMode((v) => (v === "map" ? "stage" : "map"));
    } else if (mode === "stage") {
      if (key === " " && !(e.target instanceof HTMLElement && e.target.closest("button, a, [role=menuitem]"))) {
        e.preventDefault();
        jamBoard().toggleTransport();
      } else if (key === "escape" && (playing || session)) {
        e.preventDefault();
        jamBoard().panic();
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
      <Button size="sm" variant="secondary" icon="plus" onClick={() => void choose()}>
        Add sounds
      </Button>
      <FromLibraryButton onPick={addFiles} exts={AUDIO_EXTS} multiple />
    </>
  );

  return (
    <div className={s.root} data-design="jam" id={`${DROP}window`} data-file-drop-target="">
      <ToolHeader aria-label="Jam">
        <SegmentedControl
          aria-label="Stage or performance map"
          value={mode}
          onChange={(v) => setMode(v as "stage" | "map")}
          options={[
            { value: "stage", label: "Stage" },
            { value: "map", label: "Map" },
          ]}
        />
        <IconButton icon="file-plus" size="sm" label="New stage" onClick={() => void jamBoard().newProject()} />
      </ToolHeader>

      <SessionList
        sessions={sessions}
        selected={mode === "map" ? shownMap : undefined}
        onOpen={openMap}
      />

      <main className={s.main}>
        {mode === "map" ? (
          shownMap ? (
            <MapView key={shownMap} sessionId={shownMap} />
          ) : (
            <div className={s.empty}>
              <p>No takes yet. Touch anything on the stage and it is recorded.</p>
              <Button size="sm" variant="secondary" onClick={() => setMode("stage")}>
                To the stage
              </Button>
            </div>
          )
        ) : channels.length === 0 ? (
          <div className={s.empty}>
            <Icon name="audio-lines" size={40} />
            <p className={s.lead}>Put some stems on the stage.</p>
            <p>Drop up to eight sounds here: the parts of one song, or loops of your own. They listen to each other and start in time.</p>
            <div className={s.emptyActions}>{ready ? add : null}</div>
            {busy && <p role="status">{busy}…</p>}
          </div>
        ) : (
          <div className={s.stage}>
            <div className={s.room}>
              <Body />
              <div className={s.transport}>
                <Button variant="primary" icon={playing ? "square" : "play"} onClick={() => jamBoard().toggleTransport()} data-tip="Space">
                  {pass ? "Finish the pass" : playing ? "Stop" : "Play"}
                </Button>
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
                <Button size="sm" variant="secondary" onClick={() => jamBoard().panic()} data-tip="Everything back to rest on the next beat (Esc)">
                  Panic
                </Button>
                <Recording />
                {pass && <span className={s.pass}>Playing over “{pass.version.name}”. Only what you touch is replaced.</span>}
              </div>
              <div className={s.add}>{add}</div>
              {busy && (
                <p className={s.busy} role="status">
                  {busy}…
                </p>
              )}
              {!session && !pass && last && (
                <div className={s.last}>
                  <span>
                    {last.name}, {clock(last.lengthMs)}
                  </span>
                  <Button size="sm" variant="primary" onClick={() => openMap(last.id)}>
                    Open its map
                  </Button>
                  <IconButton icon="x" size="sm" label="Dismiss" onClick={() => useJam.setState({ last: null })} />
                </div>
              )}
            </div>
            <Strips />
          </div>
        )}
        {problem && (
          <div className={s.problem} role="alert">
            <Icon name="triangle-alert" size={14} />
            <span>{problem}</span>
            <Button size="sm" variant="ghost" onClick={() => useJam.setState({ problem: "" })}>
              Dismiss
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
