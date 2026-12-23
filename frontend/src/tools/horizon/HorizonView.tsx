/**
 * Horizon: your sounds as a landscape, a song you draw as one line across it.
 * The painting owns the window; slips and weights appear when they're needed.
 */
import { useEffect, useRef, useState } from "react";
import { Button, Icon, IconButton, SegmentedControl, ToolHeader } from "@/components";
import { useKeepAwake } from "@/desktop/window/hooks";
import { registerDropTarget } from "@/lib/dropTargets";
import { useToolHandoff } from "@/lib/embed";
import { useBeforeLeave } from "@/lib/popout";
import { useWindowKey } from "@/lib/shortcuts";
import { DepsGate } from "@/tools/_kit";
import type { ToolViewProps } from "../index";
import { CrossSlip, PLOT_DROP } from "./crossings";
import { GhostSlip } from "./ghosts";
import { linger } from "./ghosts/ghosts";
import { DareCard, Deck } from "./dares/Card";
import Forks from "./forks";
import { openForks } from "./forks/open";
import { handleKey } from "./keys";
import { activePath, gathering, songBars, type Block } from "./model";
import { pinPress } from "./pin";
import { disposePreview } from "./preview";
import { scoreOf } from "./score";
import { bodiesByPath } from "./pictures";
import { Session } from "./session";
import { useHorizon } from "./store";
import { Blueprint } from "./ui/Blueprint";
import { Stage, Table } from "./ui/Bodies";
import { Dial } from "./ui/Dial";
import { EffectDrawer } from "./ui/Effect";
import { ExportSheet } from "./ui/Export";
import { sceneView } from "./ui/geometry";
import { Scroll } from "./ui/Scroll";
import { Slip } from "./ui/Slip";
import { Wall } from "./ui/Wall";
import { Welcome } from "./ui/Welcome";
import s from "./ui/horizon.module.css";

const DROP = "horizon-drop:";

const time = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function Header({ session }: { session: Session }) {
  const name = useHorizon((x) => x.name);
  const doc = useHorizon((x) => x.doc);
  const past = useHorizon((x) => x.past.length);
  const future = useHorizon((x) => x.future.length);
  const view = useHorizon((x) => x.view);
  const blueprint = useHorizon((x) => x.blueprint);
  const redraw = useHorizon((x) => x.redraw);
  const ghostsOpen = useHorizon((x) => x.ghostsOpen);
  const soundOff = useHorizon((x) => x.soundOff);
  const growing = useHorizon((x) => x.growing);
  const st = useHorizon.getState;
  const bars = songBars(doc);
  const zoomed = view.to - view.from < bars - 1;
  const has = doc.parts.length > 0 || doc.horizon.length > 0;
  const [tempo, setTempo] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const commitTempo = () => {
    const v = Number(tempo);
    setTempo(null);
    if (v >= 40 && v <= 240 && v !== doc.tempoBpm) st().edit((d) => ({ ...d, tempoBpm: v }));
  };
  return (
    <ToolHeader aria-label="Horizon">
      <input className={s.name} aria-label="Name of the piece" value={name} onChange={(e) => st().set({ name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      {has && (
        <span className={s.meta}>
          <input
            className={s.tempo}
            aria-label="Tempo in BPM"
            inputMode="decimal"
            value={tempo ?? String(Math.round(doc.tempoBpm * 10) / 10)}
            onChange={(e) => setTempo(e.target.value)}
            onBlur={() => tempo !== null && commitTempo()}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className={s.bpm}>BPM</span>
          <input
            className={s.key}
            aria-label="Key"
            placeholder="key?"
            value={key ?? doc.key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => {
              if (key !== null) st().edit((d) => ({ ...d, key: key.trim() }));
              setKey(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </span>
      )}
      <span className={s.spring} />
      <Button size="sm" variant="ghost" aria-label="Undo" disabled={!past} onClick={() => st().undo()} data-tip="Undo (Ctrl+Z)">
        ↶
      </Button>
      <Button size="sm" variant="ghost" aria-label="Redo" disabled={!future} onClick={() => st().redo()} data-tip="Redo (Ctrl+Y)">
        ↷
      </Button>
      {has && (
        <SegmentedControl
          size="sm"
          aria-label="How close"
          value={zoomed ? "scene" : "scroll"}
          onChange={(v) => st().set({ view: v === "scroll" ? { from: -0.5, to: bars + 0.5 } : sceneView(session.barNow(), bars) })}
          options={[
            { value: "scroll", label: "Scroll", tip: "The whole song (1)" },
            { value: "scene", label: "Scene", tip: "Close enough to take hold of things (2)" },
          ]}
        />
      )}
      {has && (
        <Button size="sm" className={s.fold} icon="layers" aria-label="Ghosts" variant={ghostsOpen ? "secondary" : "ghost"} aria-pressed={ghostsOpen} onClick={() => st().set({ ghostsOpen: !ghostsOpen, sel: null, blueprint: false, crossingAt: null })} data-tip="Lay finished songs' shapes under yours">
          Ghosts
        </Button>
      )}
      {has && (
        <Button size="sm" className={s.fold} icon="map" aria-label="Blueprint" variant={blueprint ? "secondary" : "ghost"} aria-pressed={blueprint} onClick={() => st().set({ blueprint: !blueprint })} data-tip="The same song as a plan (B)">
          Blueprint
        </Button>
      )}
      {!gathering(doc) && (
        <>
          <Button size="sm" className={s.fold} aria-label="Redraw" variant={redraw ? "secondary" : "ghost"} aria-pressed={redraw} icon="brush" onClick={() => st().set({ redraw: !redraw, blueprint: false })} data-tip="Draw a new horizon. Locked things stay; the old land stays as a trail. (R)">
            Redraw
          </Button>
          <Button size="sm" className={s.fold} aria-label="Fork" variant="ghost" icon="workflow" onClick={() => openForks(session, null)} data-tip="Three ways onwards from the end (F). Three endings: E">
            Fork
          </Button>
          <Button size="sm" className={s.fold} aria-label="Grow again" variant="ghost" icon="sparkles" loading={growing} onClick={() => void session.grow(doc.horizon)} data-tip="Same horizon, different land">
            Again
          </Button>
        </>
      )}
      <IconButton size="sm" icon={soundOff ? "bell" : "headphones"} label={soundOff ? "Sound is off. Turn it on" : "Turn the sound off"} aria-pressed={soundOff} data-tip={soundOff ? "Sound is off (it stays off)" : "Sound off"} onClick={() => st().set({ soundOff: !soundOff })} />
      {soundOff && <span className={s.meta}>sound off</span>}
      <Button size="sm" className={s.fold} aria-label="Wall" variant="ghost" icon="images" onClick={() => st().set({ overlay: "pieces" })} data-tip="Your other pieces">
        Wall
      </Button>
      <Button size="sm" variant="primary" icon="download" disabled={!has} onClick={() => st().set({ overlay: "export" })}>
        Export
      </Button>
    </ToolHeader>
  );
}

function Pin({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const redraw = useHorizon((x) => x.redraw);
  if (!doc.parts.length || !gathering(doc) || redraw) return null;
  const on = doc.pin !== null;
  return (
    <div className={s.pinPress} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className={s.seal} aria-pressed={on} aria-label={on ? "Unpin the moment" : "Pin this moment"} data-tip="Push sounds together until it gets you, then press (P)" onClick={() => pinPress(session)}>
        {on ? "kept" : "pin"}
      </button>
      <span className={s.hint}>{on ? "Kept. Now draw the horizon: drag across the silk." : "Press when it gets you. Or just draw a horizon."}</span>
    </div>
  );
}

function Banners({ session }: { session: Session }) {
  const problem = useHorizon((x) => x.problem);
  const notes = useHorizon((x) => x.notes);
  const redraw = useHorizon((x) => x.redraw);
  const growing = useHorizon((x) => x.growing);
  const waiting = useHorizon((x) => x.growing && x.arriving.length > 0);
  const needsTouch = useHorizon((x) => x.needsTouch);
  const set = useHorizon.getState().set;
  if (needsTouch)
    return (
      <div className={s.banner} role="status">
        The browser is holding the sound back.
        <Button size="sm" variant="primary" onClick={() => session.wake()}>
          Let it play
        </Button>
      </div>
    );
  const text = problem || (waiting ? "Still listening. The land rises when everyone has been heard." : growing ? "The land is rising…" : redraw ? "Drag across the silk, left to right. Esc keeps what you have." : notes.join(" "));
  if (!text) return null;
  return (
    <div className={s.banner} role={problem ? "alert" : "status"}>
      <span>{text}</span>
      {!growing && <IconButton size="sm" icon="x" label="Dismiss" onClick={() => set(problem ? { problem: "" } : redraw ? { redraw: false } : { notes: [] })} />}
    </div>
  );
}

const KINDS: Record<string, string> = { drawn: "Drawn", stay: "Stayed", turn: "Turned", leap: "Leapt", ending: "Ending", dare: "Dared", cross: "Crossed", linger: "Lingered", jam: "Jam" };

const pathName = (p: { kind: string; atBar: number }, i: number): string => `${KINDS[p.kind] ?? "Path"} ${p.atBar > 0 ? `at ${Math.round(p.atBar) + 1}` : i + 1}`;

/** Offered once: long flat ground can be beautiful. */
function LingerOffer({ session }: { session: Session }) {
  const offer = useHorizon((x) => x.lingerOffer);
  const ghosts = useHorizon((x) => x.doc.ghosts);
  if (!offer) return null;
  const done = () => useHorizon.getState().set({ lingerOffer: false });
  const marked = () => useHorizon.getState().edit((d) => ({ ...d, lingered: true }));
  return (
    <div className={s.banner} role="status">
      <span>
        This turns a lot more often than {ghosts.length ? "your ghosts do" : "finished songs do"}. Stay with one idea, twice as long?
      </span>
      <Button
        size="sm"
        variant="primary"
        onClick={() => {
          done();
          void linger(session, -1);
        }}
      >
        Linger
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          done();
          marked();
        }}
      >
        No, keep moving
      </Button>
    </div>
  );
}

/** Untaken paths: earlier lands, one press away. */
function Trails() {
  const paths = useHorizon((x) => x.doc.paths);
  const active = useHorizon((x) => x.doc.activeId);
  const names = useHorizon((x) => x.doc.pathNames);
  const real = paths.filter((p) => p.blocks.length > 0 || p.id === active);
  if (real.length < 2) return null;
  return (
    <div className={s.trails} role="group" aria-label="Paths" onPointerDown={(e) => e.stopPropagation()}>
      {real.slice(-7).map((p, i) => (
        <button key={p.id} type="button" className={s.tab} aria-pressed={p.id === active} data-tip={p.id === active ? "You are here" : `${p.reason || "Walk this one instead"}`} onClick={() => useHorizon.getState().edit((d) => ({ ...d, activeId: p.id }))}>
          {names[p.id] || pathName(p, i)}
        </button>
      ))}
    </div>
  );
}

function Transport({ session }: { session: Session }) {
  const playing = useHorizon((x) => x.playing);
  const bar = useHorizon((x) => x.bar);
  const bpm = useHorizon((x) => x.doc.tempoBpm);
  return (
    <div className={s.transport}>
      <button type="button" className={s.play} aria-label={playing ? "Stop" : "Play"} data-tip={playing ? "Stop (Space)" : "Walk (Space)"} onClick={() => session.toggle()}>
        <Icon name={playing ? "pause" : "play"} size={20} />
      </button>
      <span className={s.where}>
        bar {Math.floor(bar) + 1} · {time((bar * 240) / (bpm || 120))}
      </span>
    </div>
  );
}

function Plan({ session }: { session: Session }) {
  const doc = useHorizon((x) => x.doc);
  const solo = useHorizon((x) => x.solo);
  const bodies = useHorizon((x) => x.bodies);
  const sel = useHorizon((x) => x.sel);
  const bar = useHorizon((x) => x.bar);
  const view = useHorizon((x) => x.view);
  const st = useHorizon.getState;
  const byPath = bodiesByPath(bodies);
  return (
    <Blueprint
      score={scoreOf(doc, solo)}
      bodies={Object.fromEntries(doc.parts.map((p) => [p.id, byPath[p.path]]))}
      selection={sel?.block ? [sel.block] : []}
      onSelect={(ids) => {
        const b = activePath(st().doc).blocks.find((x) => x.id === ids[0]);
        st().select(b ? { part: b.source, block: b.id } : null);
      }}
      onChange={(blocks, phase) => {
        if (phase === "start") st().begin();
        const next = new Map(blocks.map((b) => [b.id, b]));
        const gain = new Map(st().doc.parts.map((p) => [p.id, p.gainDb]));
        st().edit((d) => ({
          ...d,
          paths: d.paths.map((p) =>
            p.id === d.activeId
              ? { ...p, blocks: blocks.map((b) => ({ ...(p.blocks.find((x) => x.id === b.id) as Block | undefined), ...(next.get(b.id) as Block), gainDb: b.gainDb - (gain.get(b.source) ?? 0) })) }
              : p,
          ),
        }));
        if (phase === "end") st().end();
      }}
      playheadBar={bar}
      onSeek={(b) => session.walk(b)}
      locked={activePath(doc).locked}
      view={view}
      onView={(v) => st().set({ view: v })}
    />
  );
}

export default function HorizonView(_: ToolViewProps) {
  const [session, setSession] = useState<Session | null>(null);
  const held = useRef<Session | null>(null);
  const blueprint = useHorizon((x) => x.blueprint);
  const overlay = useHorizon((x) => x.overlay);
  const pen = useHorizon((x) => x.bloomPen);
  const busy = useHorizon((x) => x.playing || x.jobs.length > 0);
  const growing = useHorizon((x) => x.growing);

  useEffect(() => {
    const next = new Session();
    held.current = next;
    setSession(next);
    void next.start();
    // a handle for checks in development builds and the browser harness
    if (import.meta.env.DEV || window.location.port) Object.assign(window, { __horizon: { session: next, store: useHorizon } });
    return () => {
      held.current = null;
      disposePreview();
      void next.dispose();
    };
  }, []);

  useEffect(
    () =>
      registerDropTarget(DROP, (rest, paths) => {
        useHorizon.getState().set({ overlay: null });
        const plot = `${DROP}${rest}`;
        void held.current?.drop(paths, plot.startsWith(PLOT_DROP) ? plot.slice(PLOT_DROP.length) : "");
      }),
    [],
  );
  useToolHandoff("horizon", (h) => {
    const s0 = held.current;
    if (!s0) return;
    void s0.start().then(async () => {
      if (h.project?.id) await s0.openPiece(h.project.id);
      if (h.inputs.length) await s0.add(h.inputs);
    });
  });
  useBeforeLeave("horizon", async () => {
    await held.current?.flush();
  });
  useKeepAwake(busy ? "Horizon is playing" : null);
  useWindowKey("keydown", (e) => {
    if (held.current) handleKey(e, held.current);
  });

  return (
    <div className={s.root} data-design="horizon" id={`${DROP}window`} data-file-drop-target="" onPointerDownCapture={() => session?.wake()} onKeyDownCapture={() => session?.wake()}>
      {session && (
        <>
          <Header session={session} />
          <DepsGate moduleId="horizon" />
          <div className={s.main}>
            {blueprint ? (
              <Plan session={session} />
            ) : (
              <Scroll session={session}>
                {(g) => (
                  <>
                    <Stage session={session} />
                    {pen && <Dial g={g} />}
                  </>
                )}
              </Scroll>
            )}
            <Welcome session={session} />
            <Pin session={session} />
            <Trails />
            <Banners session={session} />
            {!growing && !pen && <EffectDrawer session={session} />}
            <Slip session={session} />
            <CrossSlip session={session} />
            <GhostSlip session={session} />
            <LingerOffer session={session} />
            <Forks session={session} />
            <DareCard session={session} />
            {overlay === "pieces" && <Wall session={session} />}
            {overlay === "export" && <ExportSheet session={session} />}
          </div>
          <Table session={session}>
            <Transport session={session} />
            <Deck session={session} />
          </Table>
        </>
      )}
    </div>
  );
}
