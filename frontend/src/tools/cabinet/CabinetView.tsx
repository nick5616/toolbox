/**
 * Cabinet: a collector's cabinet of strange sound effects. The shelf picks one,
 * the bench shows it at full size, the bar underneath feeds it (your own file,
 * or the note pads) and keeps what comes out.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { EffectPanel } from "@/blocks/cabinet/EffectPanel";
import { Button, Icon, ToolHeader, toast } from "@/components";
import { useKeepAwake } from "@/desktop/window/hooks";
import { LastExport } from "@/editor/export/LastExport";
import { FilesService } from "@/lib/api";
import { registerDropTarget } from "@/lib/dropTargets";
import { useToolHandoff } from "@/lib/embed";
import { useWindowKey } from "@/lib/shortcuts";
import { useJobs } from "@/state/jobs";
import type { ToolViewProps } from "../index";
import { AUDIO_EXTS, isAudioPath } from "./files";
import { PAD_NOTES } from "./loops";
import { Session } from "./session";
import { useCabinet } from "./store";
import { RackStrip } from "./ui/RackStrip";
import { Racks } from "./ui/Racks";
import { Shelf } from "./ui/Shelf";
import { PAD_KEYS, SourceBar } from "./ui/SourceBar";
import "./ui/tokens.css";
import s from "./CabinetView.module.css";

const DROP = "cabinet-drop:";

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range"));

export default function CabinetView(_: ToolViewProps) {
  const [session, setSession] = useState<Session | null>(null);
  const state = useCabinet();
  const [struck, setStruck] = useState({ note: 0, at: 0 });
  const held = useRef<Session | null>(null);

  useEffect(() => {
    const next = new Session();
    held.current = next;
    setSession(next);
    void next.start();
    // a handle for checks in development builds and the browser harness
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __cabinet: { session: next, store: useCabinet } });
    return () => {
      held.current = null;
      void next.dispose();
    };
  }, []);

  const openPaths = (paths: string[]) => {
    const path = paths.find(isAudioPath);
    if (path) void held.current?.open(path);
    else if (paths.length) toast({ title: "Cabinet takes sound (or video with sound)", tone: "warn" });
  };
  const openRef = useRef(openPaths);
  openRef.current = openPaths;
  useEffect(() => registerDropTarget(DROP, (_rest, paths) => openRef.current(paths)), []);
  useToolHandoff("cabinet", (h) => {
    if (h.inputs.length) openPaths(h.inputs);
  });

  useKeepAwake(state.recording !== null ? "Cabinet is recording" : null);

  useWindowKey("keydown", (e) => {
    if (!session || e.defaultPrevented || typing(e.target)) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === "z" || key === "y") {
        e.preventDefault();
        session.undoRack(key === "y" || e.shiftKey);
      }
      return;
    }
    if (e.altKey || e.repeat) return;
    const pad = PAD_KEYS.indexOf(key);
    if (pad >= 0) {
      e.preventDefault();
      session.hit(PAD_NOTES[pad]!);
      setStruck({ note: PAD_NOTES[pad]!, at: e.timeStamp || 1 });
    } else if (key === "r") {
      e.preventDefault();
      void session.record();
    } else if (e.key === " " && !(e.target instanceof HTMLElement && e.target.closest("button, a, [role=slider], [role=menuitem]"))) {
      e.preventDefault();
      session.toggle();
    }
  });

  const choose = async () => {
    try {
      const paths = (await FilesService.PickWith("Choose a sound", AUDIO_EXTS.map((x) => `.${x}`), false)) ?? [];
      openPaths(paths);
    } catch {
      // closing the chooser is not a mistake
    }
  };

  const overview = useCallback((n: number) => session?.overview(n) ?? new Float32Array(n), [session, state.read]);
  const position = useCallback(() => session?.position() ?? 0, [session]);
  const progress = useJobs((j) => Math.max(0, j.byId[state.jobs[0] ?? ""]?.progress ?? 0));
  const slot = state.slots.find((x) => x.id === state.active) ?? state.slots[0]!;

  return (
    <div className={s.root} data-design="cabinet" id={`${DROP}window`} data-file-drop-target="" onPointerDownCapture={() => session?.wake()} onKeyDownCapture={() => session?.wake()}>
      <ToolHeader aria-label="Cabinet">
        <Racks slots={state.slots} onLoad={(slots) => session?.load(slots)} />
      </ToolHeader>

      <div className={s.main}>
        <Shelf slots={state.slots} active={slot.id} playing={!state.needsTouch && (state.playing || !state.source.file)} onChoose={(id) => session?.choose(id)} onStack={(id) => session?.stack(id)} />
        <div className={s.stage}>
          <RackStrip
            slots={state.slots}
            active={slot.id}
            onSelect={(id) => useCabinet.setState({ active: id })}
            onBypass={(id) => session?.bypass(id)}
            onRemove={(id) => session?.remove(id)}
            onMove={(id, to) => session?.move(id, to)}
          />
          <div className={s.panel}>
            {session && (
              <EffectPanel
                key={`${slot.id}:${slot.effect}`}
                controller={session.controller(slot)}
                plain={state.plain}
                onPlainChange={(plain) => useCabinet.setState({ plain })}
                onTouch={() => session.wake()}
              />
            )}
            {!state.source.file && !state.busy && (
              <button type="button" className={s.invite} onClick={() => void choose()}>
                <Icon name="folder-open" size={16} />
                Drop a song in, and everything here plays it
              </button>
            )}
            {state.needsTouch && (
              <button type="button" className={s.hear} onClick={() => session?.wake()}>
                <Icon name="volume-2" size={22} />
                Hear it
              </button>
            )}
          </div>
        </div>
      </div>

      {state.problem && (
        <div className={s.problem} role="alert">
          <Icon name="triangle-alert" size={14} />
          <span>{state.problem}</span>
          <Button size="sm" variant="ghost" onClick={() => useCabinet.setState({ problem: "" })}>
            Dismiss
          </Button>
        </div>
      )}

      {state.results.length > 0 && (
        <div className={s.results}>
          {state.results.slice(0, 1).map((r) => (
            <LastExport key={r.path} path={r.path} outputId={r.outputId} moduleId="cabinet" label={r.label} onDismiss={() => session?.dismiss(r.path)} />
          ))}
        </div>
      )}

      <SourceBar
        source={state.source}
        playing={state.playing}
        busy={state.busy}
        recording={state.recording}
        rendering={state.jobs.length > 0}
        progress={progress}
        tail={state.tail}
        struck={struck}
        onToggle={() => session?.toggle()}
        overview={overview}
        position={position}
        onSeek={(x) => session?.seek(x)}
        onLoop={(r) => session?.loop(r)}
        onChoose={() => void choose()}
        onFile={(p) => openPaths([p])}
        onNoFile={() => session?.clear()}
        onPad={(n) => session?.hit(n)}
        onRecord={() => void session?.record()}
        onRender={() => void session?.render()}
        onTail={(tail) => useCabinet.setState({ tail })}
      />
    </div>
  );
}
