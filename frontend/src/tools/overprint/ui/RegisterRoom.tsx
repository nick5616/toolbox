/**
 * Registration: a song prints out of register until its grid is right. Its
 * hits are one ink, the beats of the grid the other. Slide the beats until the
 * two land on each other and turn a third colour; check by ear with the click.
 */
import type { RegisterData } from "@bindings/modules/overprint/models";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { drawRegister, inRegister } from "@/blocks/looks/press";
import { OverprintService } from "@/lib/api";
import { useWindowKey } from "@/lib/shortcuts";
import { barAt, barMs, beatsBetween, gridError, inkHex, inkIndex, steady, stretchTo, tapTempo, TAP_RESET_MS, type Grid, type Group } from "../model";
import { useOverprint, type Session } from "../session";
import s from "./Overprint.module.css";

type Hits = { ms: number; strength: number }[];

/** Beats shown on a strip. */
const BEATS = 8;
const MAGNET_MS = 11;

export function RegisterRoom({ session }: { session: Session }) {
  const doc = useOverprint((x) => x.history.present);
  const chosen = useOverprint((x) => x.group);
  const studies = useOverprint((x) => x.studies);
  const g = doc.groups.find((x) => x.id === chosen) ?? doc.groups[0];

  if (!g) return <p style={{ margin: "auto" }}>Add a song first.</p>;

  return (
    <div className={s.register}>
      <nav className={s.plates} aria-label="Songs">
        {doc.groups.map((x) => (
          <button key={x.id} type="button" className={s.plate} style={{ "--ink": inkHex(x.ink) } as React.CSSProperties} aria-current={x.id === g.id} onClick={() => useOverprint.setState({ group: x.id })}>
            <b>{x.name}</b>
            <span className={`${s.stamp} ${x.grid.confirmed ? "" : s.stampOut}`}>{x.grid.confirmed ? "Beat checked" : "Beat found by ear"}</span>
          </button>
        ))}
      </nav>
      <Bench key={g.id} group={g} session={session} heard={g.tracks.some((t) => studies.get(t.id)?.heard)} />
    </div>
  );
}

function Bench({ group: g, session, heard }: { group: Group; session: Session; heard: boolean }) {
  const [data, setData] = useState<RegisterData | null>(null);
  const [anchor, setAnchor] = useState(0);
  const click = useOverprint((x) => x.click);
  const playing = useOverprint((x) => x.playing);
  const taps = useRef<number[]>([]);
  const [tapped, setTapped] = useState(0);
  const grid = g.grid;

  useEffect(() => {
    let live = true;
    void OverprintService.Registration(session.doc as never, g.id).then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, [session, g.id, heard]);

  const hits: Hits = useMemo(() => data?.hits ?? [], [data]);

  // Which bars the two strips look at: the first with enough going on, and one
  // far along, where a wrong tempo has had time to drift. They hold still
  // while you slide, and are chosen again when you let go.
  const windows = useMemo(() => {
    if (!data || !(grid.bpm > 0)) return null;
    const beat = 60000 / grid.bpm;
    const inBar = (bar: number) => hits.filter((h) => h.ms >= barMs(grid, bar) - 40 && h.ms < barMs(grid, bar + 1) - 40 && h.strength > 0.2).length;
    const busy = (bar: number) => inBar(bar) >= 3 && inBar(bar + 1) >= 3;
    const last = Math.max(0, Math.floor(barAt(grid, data.durationMs)) - 2);
    let near = 0;
    while (near < last && !busy(near)) near++;
    let far = Math.max(near, Math.floor(last * 0.85));
    while (far > near && !busy(far)) far--;
    return [near, far].map((bar) => ({ bar, from: barMs(grid, bar) - beat * 0.5, to: barMs(grid, bar) + beat * (BEATS - 0.5) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, anchor, g.id]);

  const set = (next: Grid, key: string) => session.setGrid(g.id, next, key);
  const again = () => setAnchor((a) => a + 1);
  const nudge = (ms: number) => set(steady(grid, grid.bpm, grid.firstMs + ms), "nudge");
  const tempo = (bpm: number) => {
    set(steady(grid, bpm, grid.firstMs), "bpm");
    again();
  };
  const tap = () => {
    const now = performance.now();
    const run = taps.current;
    if (run.length && now - run[run.length - 1]! > TAP_RESET_MS) run.length = 0;
    run.push(now);
    setTapped(run.length);
    const bpm = tapTempo(run);
    if (bpm) tempo(bpm);
  };
  const barOne = () => {
    // where you are listening (the song at rest: its first strong hit)
    const at = playing ? session.now() * 1000 - (g.tracks[0]?.offsetMs ?? 0) : (hits.find((h) => h.strength > 0.4)?.ms ?? grid.firstMs);
    let best = at;
    let dist = 90;
    for (const h of hits) if (h.strength > 0.2 && Math.abs(h.ms - at) < dist) [best, dist] = [h.ms, Math.abs(h.ms - at)];
    set(steady(grid, grid.bpm, best), "one");
    again();
  };
  const listenFrom = (ms: number) => void session.play(Math.max(0, ms / 1000));

  useWindowKey("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !(grid.bpm > 0)) return;
    const t = e.target as HTMLElement;
    if (t.closest?.("input, select, textarea, [role=tab], [role=menu]")) return;
    const k = e.key.toLowerCase();
    if (k === "arrowleft" || k === "arrowright") nudge((k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 20 : 2));
    else if (k === "arrowup" || k === "arrowdown") tempo(Math.round((grid.bpm + (k === "arrowup" ? 1 : -1) * (e.shiftKey ? 1 : 0.05)) * 100) / 100);
    else if (k === "t") tap();
    else if (k === "1") barOne();
    else if (k === "c") session.setClick(!click);
    else if (k === "enter" && !t.closest?.("button")) session.confirmGrid(g.id);
    else return;
    e.preventDefault();
  });

  if (!(grid.bpm > 0)) {
    return (
      <div className={s.bench}>
        <p>{heard ? "No beat was found in this song. Tap one in (T), then slide it into place." : "Still listening to this song."}</p>
        {heard && (
          <div className={s.controls}>
            <button type="button" className={s.key} onClick={tap}>
              Tap tempo{tapped ? ` (${tapped})` : ""}
            </button>
            <button type="button" className={s.key} onClick={() => set(steady(grid, 120, 0), "bpm")}>
              Start from 120 BPM
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={s.bench}>
      <div className={s.benchHead}>
        <h2 className={s.wood}>{g.name}</h2>
        <span className={`${s.stamp} ${grid.confirmed ? "" : s.stampOut}`}>{grid.confirmed ? "Beat checked" : "Beat found by ear"}</span>
        <p className={s.hint}>Slide the dark beats onto the {" "}coloured hits, at the start and far along. They turn one colour when they meet.</p>
      </div>
      {windows && data ? (
        <>
          <Strip session={session} group={g} hits={hits} window={windows[0]!} title="At the start" onSlide={(dms, from) => set(steady(from, from.bpm, from.firstMs + dms), "slide")} onDone={again} onListen={() => listenFrom(windows[0]!.from - 200)} />
          <Strip
            session={session}
            group={g}
            hits={hits}
            window={windows[1]!}
            title="Far along"
            onSlide={(dms, from) => {
              const beats = Math.max(1, Math.round(barAt(from, windows[1]!.from + 60000 / from.bpm / 2) * 4));
              set(stretchTo(from, beats, barMs(from, beats / 4) + dms), "stretch");
            }}
            onDone={again}
            onListen={() => listenFrom(windows[1]!.from - 200)}
          />
        </>
      ) : (
        <p className={s.dim}>Reading the hits…</p>
      )}
      <div className={s.controls}>
        <button type="button" className={`${s.key} ${s.primary}`} onClick={() => (playing ? session.stop() : listenFrom(Math.max(0, grid.firstMs - 100)))}>
          {playing ? "Stop" : "Listen"}
        </button>
        <button type="button" className={s.key} aria-pressed={click} data-tip="Click track (C)" onClick={() => session.setClick(!click)}>
          Click
        </button>
        <span className={s.group}>
          <button type="button" className={`${s.key} ${s.small}`} onClick={() => tempo(grid.bpm / 2)} aria-label="Half time">
            ½
          </button>
          <input
            className={`${s.field} ${s.bpm}`}
            aria-label="Tempo in BPM"
            inputMode="decimal"
            key={grid.bpm}
            defaultValue={Math.round(grid.bpm * 100) / 100}
            onBlur={(e) => Number(e.target.value) > 0 && Math.abs(Number(e.target.value) - grid.bpm) > 0.005 && tempo(Number(e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className={s.dim}>BPM</span>
          <button type="button" className={`${s.key} ${s.small}`} onClick={() => tempo(grid.bpm * 2)} aria-label="Double time">
            ×2
          </button>
        </span>
        <button type="button" className={s.key} data-tip="Tap along (T)" onClick={tap}>
          Tap{tapped > 1 ? ` ${tapped}` : ""}
        </button>
        <button type="button" className={s.key} data-tip="Make where you are listening the first beat of bar 1 (key 1)" onClick={barOne}>
          Bar 1 is here
        </button>
        <span className={s.group}>
          <button type="button" className={`${s.key} ${s.small}`} aria-label="Nudge the beats earlier" data-tip="Left arrow" onClick={() => nudge(-2)}>
            ◀
          </button>
          <button type="button" className={`${s.key} ${s.small}`} aria-label="Nudge the beats later" data-tip="Right arrow" onClick={() => nudge(2)}>
            ▶
          </button>
        </span>
        <button type="button" className={`${s.key} ${grid.confirmed ? "" : s.primary}`} style={{ marginLeft: "auto" }} onClick={() => session.confirmGrid(g.id, !grid.confirmed)}>
          {grid.confirmed ? "Not right after all" : "The beat is right"}
        </button>
      </div>
    </div>
  );
}

interface StripProps {
  session: Session;
  group: Group;
  hits: Hits;
  window: { bar: number; from: number; to: number };
  title: string;
  onSlide(dms: number, from: Grid): void;
  onDone(): void;
  onListen(): void;
}

function Strip({ session, group: g, hits, window: w, title, onSlide, onDone, onListen }: StripProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<{ x: number; grid: Grid } | null>(null);
  const grid = g.grid;
  const err = gridError(hits, grid, w.from, w.to);
  const snapped = err !== null && inRegister(err);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(see);
    ro.observe(el);
    see();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const x = c.getContext("2d");
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the pencil lines fall on the grid's beats: count from a downbeat
    const down = barMs(grid, Math.round(barAt(grid, w.from + 60000 / grid.bpm)));
    const beat = 60000 / grid.bpm;
    const off = err ?? 0;
    const inWindow = hits.filter((h) => h.ms > w.from - beat && h.ms < w.to);
    const ink = inkIndex(g.ink);
    drawRegister(x, size.w, size.h, {
      a: inWindow.map((h) => ({ ms: h.ms - down, strength: h.strength })),
      b: beatsBetween(grid, w.from - beat, w.to).map((b) => ({ ms: b.ms - down - off, strength: b.down ? 0.95 : 0.6 })),
      inkA: ink,
      inkB: ink === 2 || ink === 7 ? 0 : 2,
      offsetMs: off,
      fromMs: w.from - down,
      toMs: w.to - down,
      beatMs: beat,
    });
  }, [size, grid, hits, w, err, g.ink]);

  useEffect(() => {
    let frame = 0;
    const offset = g.tracks[0]?.offsetMs ?? 0;
    const tick = () => {
      const el = cursor.current;
      if (el) {
        const at = (session.now() * 1000 - offset - w.from) / (w.to - w.from);
        el.style.display = useOverprint.getState().playing && at >= 0 && at <= 1 ? "" : "none";
        el.style.left = `${at * 100}%`;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [session, g.tracks, w]);

  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    const el = box.current;
    if (!d || !el) return;
    let dms = ((e.clientX - d.x) / el.clientWidth) * (w.to - w.from);
    // magnetic: close enough lands exactly
    const start = gridError(hits, d.grid, w.from, w.to);
    if (start !== null && Math.abs(start + dms) < MAGNET_MS) dms = -start;
    onSlide(dms, d.grid);
  };
  const stop = () => {
    if (drag.current) onDone();
    drag.current = null;
  };

  const says = err === null ? "nothing to line up here" : snapped ? "lined up" : `beats ${Math.round(Math.abs(err))} ms ${err > 0 ? "late" : "early"}`;

  return (
    <div className={`${s.paper} ${s.strip}`}>
      <div className={s.stripHead}>
        <span>
          {title} · bar {w.bar + 1}{" "}
          <button type="button" className={`${s.key} ${s.small}`} onClick={onListen}>
            Hear it
          </button>
        </span>
        <span role="status">{says}</span>
      </div>
      <div
        ref={box}
        className={s.stripBody}
        role="img"
        aria-label={`${title}: ${says}. Arrow keys nudge the beats.`}
        tabIndex={0}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, grid };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <canvas ref={canvas} />
        <div ref={cursor} className={s.cursor} style={{ display: "none" }} />
      </div>
    </div>
  );
}
